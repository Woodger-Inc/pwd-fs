import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createTempFs, type DeduplicationOptions } from '../index';
import { fileSystemCases } from '../test-utils';
import * as content from './content';

const options = { strategy: 'hardlink' } as const;
const stale = { code: 'ERR_FS_STALE_PLAN' };

describe('Hard-link deduplication', () => {
  it('requires an explicit strategy and honors scan settings and pre-cancellation', async () => {
    await using root = await createTempFs();
    const signal = AbortSignal.abort();
    root.sync.write('file', 'data');
    root.sync.symlink('file', 'dangling');
    root.sync.remove('file');
    for (const { files, assertError } of fileSystemCases(root)) {
      for (const invalid of [undefined, {}, { strategy: 'delete' }]) {
        await assertError(() => files.planDeduplication('missing', invalid as DeduplicationOptions), {
          name: 'TypeError'
        });
      }
      await assertError(() => files.planDeduplication('missing', { ...options, minSize: -1 }), { name: 'RangeError' });
      await assertError(() => files.planDeduplication('dangling', options), { code: 'ENOTDIR' });
      await assertError(() => files.planDeduplication('missing', { ...options, signal }), { name: 'AbortError' });
    }
    await assert.rejects(root.planDeduplication('.', { ...options, concurrency: 0 }), RangeError);
  });

  it('groups only peers with matching device, owner, group and mode before reading any bytes', async t => {
    await using root = await createTempFs();
    const names = ['a', 'b', 'c', 'd', 'device', 'owner', 'group', 'mode'];
    for (const file of names) root.sync.write(file, 'x');
    const lstat = fs.lstatSync;
    function metadata(file: string) {
      const stats = lstat(file, { bigint: true });
      if (stats.isFile()) {
        const name = path.basename(file);
        if (name === 'device') stats.dev += 1n;
        if (name === 'owner') stats.uid += 1n;
        if (name === 'group') stats.gid += 1n;
        if (name === 'mode') stats.mode ^= 0o100n;
        if (name === 'b' || name === 'd') stats.mode ^= 0o040n;
      }
      return stats;
    }
    t.mock.method(fs, 'lstatSync', metadata);
    t.mock.method(fs.promises, 'lstat', async (file: string) => metadata(file));
    const hashes = t.mock.method(content, 'hash');
    const syncHashes = t.mock.method(content, 'hashSync');
    for (const { files } of fileSystemCases(root)) {
      const plan = await files.planDeduplication('.', options);
      assert.deepStrictEqual(plan.changes, [
        { source: 'a', destination: 'c', size: 1 },
        { source: 'b', destination: 'd', size: 1 }
      ]);
    }
    assert.strictEqual(hashes.mock.callCount(), 4);
    assert.strictEqual(syncHashes.mock.callCount(), 4);
    assert.deepStrictEqual(await root.findDuplicates(), [{ paths: names.sort(), size: 1 }]);
  });

  it('preflights the entire plan before replacing a single file and consumes a stale attempt', async () => {
    await using root = await createTempFs();
    for (const { files, api, assertError } of fileSystemCases(root)) {
      const dir = root.sync.at(api);
      for (const name of ['a', 'b', 'c', 'd']) dir.write(name, name < 'c' ? 'one' : 'two', { parents: true });
      for (const change of ['contents', 'identity', 'link count', 'symlink', 'removed']) {
        const plan = await files.planDeduplication(api, options);
        assert.strictEqual(plan.changes.length, 2);
        if (change === 'contents') dir.write('d', 'new');
        if (change === 'identity') dir.write('d', 'two', { atomic: true });
        if (change === 'link count') dir.link('c', 'extra');
        if (change === 'symlink' || change === 'removed') dir.remove('d');
        if (change === 'symlink') dir.symlink('c', 'd');
        await assertError(() => plan.apply(), stale);
        assert.strictEqual(dir.sameFile('a', 'b'), false);
        if (change === 'link count') dir.remove('extra');
        if (change === 'symlink') dir.remove('d');
        dir.write('d', 'two');
        await assertError(() => plan.apply(), stale);
      }
    }
  });

  it('rejects identical edits to both files even when timestamps cannot distinguish them', async t => {
    await using root = await createTempFs();
    const original = new Map<string, fs.BigIntStats>();
    for (const name of ['a', 'b']) {
      root.sync.write(name, 'old');
      const file = root.resolve(name);
      original.set(file, fs.lstatSync(file, { bigint: true }));
    }
    const plan = await root.planDeduplication('.', options);
    const syncPlan = root.sync.planDeduplication('.', options);
    for (const name of ['a', 'b']) root.sync.write(name, 'new');

    // Simulate a filesystem whose metadata still reports the previewed timestamps.
    const lstat = fs.lstatSync;
    const metadata = (file: string) => original.get(file) ?? lstat(file, { bigint: true });
    t.mock.method(fs, 'lstatSync', metadata);
    t.mock.method(fs.promises, 'lstat', async (file: string) => metadata(file));
    const link = t.mock.method(fs.promises, 'link');
    const linkSync = t.mock.method(fs, 'linkSync');
    await assert.rejects(plan.apply(), stale);
    assert.throws(() => syncPlan.apply(), stale);
    assert.strictEqual(link.mock.callCount() + linkSync.mock.callCount(), 0);
  });

  it('refuses a redirected parent even if the original file is still reachable through it', async () => {
    await using root = await createTempFs();
    for (const { files, api, assertError } of fileSystemCases(root)) {
      const dir = root.sync.at(api);
      dir.write('nested/b', 'data', { parents: true });
      dir.write('a', 'data');
      const plan = await files.planDeduplication(api, options);
      dir.rename('nested', 'moved');
      dir.symlink('moved', 'nested');
      await assertError(() => plan.apply(), stale);
      assert.strictEqual(dir.sameFile('a', 'moved/b'), false);
    }
  });

  it('compares the staged link byte for byte and discards it on a mismatch', async t => {
    await using root = await createTempFs();
    for (const dir of ['async', 'sync']) {
      root.sync.write(dir + '/a', 'same', { parents: true });
      root.sync.write(dir + '/b', 'same');
    }
    const plan = await root.planDeduplication('async', options);
    const syncPlan = root.sync.planDeduplication('sync', options);
    let comparisons = 0;
    function mismatch(file: string, destination: string) {
      comparisons++;
      assert.strictEqual(root.sync.sameFile(file, path.join(path.dirname(destination), 'a')), true);
      assert.strictEqual(root.sync.sameFile(file, destination), false);
      return false;
    }
    t.mock.method(content, 'equals', async (_io: unknown, file: string, dest: string) => mismatch(file, dest));
    t.mock.method(content, 'equalsSync', (_io: unknown, file: string, dest: string) => mismatch(file, dest));
    await assert.rejects(plan.apply(), stale);
    assert.throws(() => syncPlan.apply(), stale);
    assert.strictEqual(comparisons, 2);
    for (const name of ['async', 'sync']) {
      const dir = root.sync.at(name);
      assert.strictEqual(dir.sameFile('a', 'b'), false);
      assert.strictEqual(dir.stat('a').nlink, 1);
      assert.deepStrictEqual(dir.readdir().sort(), ['a', 'b']);
    }
  });

  it('removes a staged link on cancellation without changing the destination', async t => {
    await using root = await createTempFs();
    root.sync.write('a', 'x');
    root.sync.write('b', 'x');
    const controller = new AbortController();
    const settings = { ...options, signal: controller.signal };
    const plan = await root.planDeduplication('.', settings);
    settings.signal = new AbortController().signal;
    const link = fs.promises.link;
    t.mock.method(fs.promises, 'link', async (source: string, temporary: string) => {
      await link(source, temporary);
      controller.abort();
    });
    await assert.rejects(plan.apply(), { name: 'AbortError' });
    await assert.rejects(plan.apply(), stale);
    assert.strictEqual(root.sync.sameFile('a', 'b'), false);
    assert.strictEqual(root.sync.stat('a').nlink, 1);
    assert.deepStrictEqual(root.sync.readdir().sort(), ['a', 'b']);
  });

  it('reports successful renames and the original failure without removing an uncommitted copy', async t => {
    await using root = await createTempFs();
    const failure = Object.assign(new Error('rename failed'), { code: 'EIO' });
    const rename = fs.promises.rename;
    const renameSync = fs.renameSync;
    t.mock.method(fs.promises, 'rename', async (temp: string, dest: string) => {
      if (path.basename(dest) === 'c') throw failure;
      await rename(temp, dest);
    });
    t.mock.method(fs, 'renameSync', (temp: string, dest: string) => {
      if (path.basename(dest) === 'c') throw failure;
      renameSync(temp, dest);
    });
    for (const { files, api, assertError } of fileSystemCases(root)) {
      const dir = root.sync.at(api);
      for (const name of ['a', 'b', 'c']) dir.write(name, 'data', { parents: true });
      const plan = await files.at(api).planDeduplication('.', options);
      const expected = { code: 'ERR_FS_DEDUPLICATION_INCOMPLETE', applied: [plan.changes[0]], cause: failure };
      await assertError(() => plan.apply(), expected);
      assert.strictEqual(dir.sameFile('a', 'b'), true);
      assert.strictEqual(dir.sameFile('a', 'c'), false);
      assert.strictEqual(dir.read('c'), 'data');
      assert.strictEqual(dir.stat('a').nlink, 2);
      assert.deepStrictEqual(dir.readdir().sort(), ['a', 'b', 'c']);
    }
  });
});
