import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createMemoryFs, createTempFs, type Batch } from '../index';
import { fileSystemCases } from '../test-utils';

describe('FileSystem.batch', () => {
  for (const [storage, create] of [
    ['disk', () => createTempFs()],
    ['memory', () => createMemoryFs().tempDir()]
  ] as const) {
    it('previews dependent steps in order and applies once on ' + storage, async () => {
      await using root = await create();
      for (const { api, files, assertError } of fileSystemCases(root)) {
        const dir = files.at(api);
        const plan = await dir.batch(b => {
          b.mkdir('stage');
          b.write('stage/input', 'body');
          b.copyTo('stage', 'dist');
          b.write('dist/input', 'body', { ifChanged: true });
          b.move('dist/input', 'dist/result');
          b.emptyDir('stage');
          b.copyInto('dist/result', dir.at('stage'));
          b.remove('dist', { recursive: true });
        });
        assert.strictEqual(await dir.exists('.'), false);
        assert(Object.isFrozen(plan));
        assert(Object.isFrozen(plan.changes));
        assert(plan.changes.every(Object.isFrozen));
        assert.deepStrictEqual(plan.changes.map(({ index, type }) => [index, type]), [
          [0, 'mkdir'], [1, 'write'], [2, 'copyTo'], [4, 'move'],
          [5, 'emptyDir'], [6, 'copyInto'], [7, 'remove']
        ]);
        assert.deepStrictEqual(plan.changes[5], {
          index: 6, type: 'copyInto', source: path.join('dist', 'result'),
          path: path.join('stage', 'result'), effect: 'create'
        });
        assert.deepStrictEqual((await plan.apply()).applied, plan.changes);
        assert.strictEqual(await dir.read('stage/result'), 'body');
        assert.deepStrictEqual(await dir.readdir(), ['stage']);
        await assertError(() => plan.apply(), { code: 'ERR_FS_STALE_PLAN' });
      }
    });

    it('rechecks sources, destination trees and pending removals on ' + storage, async () => {
      await using root = await create();
      root.sync.write('src', 'first');
      root.sync.write('dest/old', 'old', { parents: true });
      for (const { files, assertError } of fileSystemCases(root)) {
        const build = (b: Batch) => {
          b.write('early', 'never');
          b.copyTo('src', 'dest', { overwrite: true });
        };
        const first = await files.batch(build);
        root.sync.write('src', 'later');
        await assertError(() => first.apply(), { code: 'ERR_FS_STALE_PLAN' });
        root.sync.write('src', 'first');
        const second = await files.batch(build);
        root.sync.write('dest/extra', 'protect');
        await assertError(() => second.apply(), { code: 'ERR_FS_STALE_PLAN' });
        assert.strictEqual(root.sync.exists('early'), false);
        assert.strictEqual(root.sync.read('dest/extra'), 'protect');
        root.sync.remove('dest/extra');
      }
    });
  }

  it('captures inputs once, closes the builder and ignores changes to unrelated siblings', async () => {
    const files = createMemoryFs({ 'config.json': 'old' });
    const buffer = new Uint8Array([0, 1, 2]);
    const data = { version: 1 };
    const options = { parents: true };
    let calls = 0;
    let saved: Batch | undefined;
    const plan = await files.batch(async b => {
      calls++;
      saved = b;
      b.write('out/data', buffer.subarray(1), options);
      buffer.fill(9);
      options.parents = false;
      await Promise.resolve();
      b.writeJson('./config.json', data, { spaces: 2 });
      data.version = 2;
    });
    assert.throws(() => saved!.mkdir('later'), TypeError);
    files.sync.write('unrelated', 'ok');
    assert.strictEqual(plan.changes[1]?.effect, 'replace');
    await plan.apply();
    assert.strictEqual(calls, 1);
    assert.deepStrictEqual(await files.readBuffer('out/data'), Buffer.from([1, 2]));
    assert.strictEqual(await files.read('config.json'), JSON.stringify({ version: 1 }, null, 2));
  });

  it('skips no-ops and compares encoded bytes against earlier writes', async () => {
    const files = createMemoryFs({ dir: null, a: 'abc' });
    const plan = files.sync.batch(b => {
      b.mkdir('dir');
      b.emptyDir('dir');
      b.remove('absent', { force: true });
      b.write('a', '616263', { encoding: 'hex', ifChanged: true });
      b.write('a', 'next');
      b.write('./a', Buffer.from('next'), { ifChanged: true });
    });
    assert.deepStrictEqual(plan.changes, [{ index: 4, type: 'write', path: 'a', effect: 'replace' }]);
    plan.apply();
    assert.strictEqual(files.sync.read('a'), 'next');
    assert.deepStrictEqual((await (await files.batch(() => {})).apply()).applied, []);
  });

  it('rejects invalid later steps without publishing earlier ones', async () => {
    const files = createMemoryFs({ 'dir/existing': 'keep' });
    for (const { files: view, assertError } of fileSystemCases(files)) {
      await assertError(() => view.batch(b => {
        b.write('first', 'data');
        b.copyTo('first', 'dir/existing');
      }), { code: 'EEXIST' });
      await assertError(() => view.batch(b => {
        b.remove('dir/existing');
        b.move('dir/existing', 'other');
      }), { code: 'ENOENT' });
      await assertError(() => view.batch(b => b.remove('dir')), { code: 'ENOTEMPTY' });
      await assertError(() => view.batch(b => b.remove('.')), { code: 'ERR_FS_PROTECTED_PATH' });
      await assertError(() => view.batch(b => b.copyTo('dir', 'dir/sub')), { code: 'ERR_FS_PATH_OVERLAP' });
      await assertError(() => view.batch(b => b.copyInto('dir', createMemoryFs())), { code: 'EXDEV' });
    }
    assert.strictEqual(files.sync.exists('first'), false);
    assert.strictEqual(files.sync.read('dir/existing'), 'keep');
  });

  it('preserves links as entries and stops before traversing an intermediate link', async () => {
    const files = createMemoryFs({ 'dir/file': 'keep' });
    files.sync.symlink('dir', 'link');
    await assert.rejects(files.batch(b => b.write('link/file', 'changed')), { code: 'ENOTSUP' });
    await assert.rejects(files.batch(b => b.write('link', 'changed')), { code: 'ERR_FS_ATOMIC_TARGET' });
    const plan = await files.batch(b => {
      b.copyTo('link', 'alias');
      b.remove('link');
      b.write('link/file', 'new', { parents: true });
    });
    await plan.apply();
    assert(files.sync.lstat('alias').isSymbolicLink());
    assert.strictEqual(files.sync.read('alias/file'), 'keep');
    assert.strictEqual(files.sync.read('link/file'), 'new');
  });

  it('rejects one-shot data, invalid JSON and asynchronous sync callbacks before mutation', async () => {
    const files = createMemoryFs();
    const callback = async (b: Batch) => { b.mkdir('never'); };
    assert.throws(() => files.sync.batch(callback as never), TypeError);
    await assert.rejects(files.batch(b => b.write('never', ['data'] as never)), TypeError);
    await assert.rejects(files.batch(b => b.writeJson('never', 1n)), TypeError);
    const failure = new Error('stop');
    await assert.rejects(files.batch(b => {
      b.mkdir('never');
      throw failure;
    }), failure);
    assert.deepStrictEqual(files.sync.readdir(), []);
  });

  it('checks cancellation before recording and consumes cancelled previews', async () => {
    const files = createMemoryFs();
    for (const { files: view, assertError } of fileSystemCases(files)) {
      const controller = new AbortController();
      const { signal } = controller;
      const plan = await view.batch(b => b.write('never', 'data'), { signal });
      controller.abort();
      await assertError(() => plan.apply(), { name: 'AbortError' });
      await assertError(() => plan.apply(), { code: 'ERR_FS_STALE_PLAN' });
      await assertError(() => view.batch(() => assert.fail(), { signal }), { name: 'AbortError' });
      assert.strictEqual(files.sync.exists('never'), false);
    }
  });

  it('reports completed steps and protects new children added during application', async t => {
    await using files = await createTempFs();
    files.sync.mkdir('old');
    const plan = await files.batch(b => {
      b.mkdir('old');
      b.write('first', 'published');
      b.remove('old', { recursive: true });
      b.write('last', 'never');
    });
    const rename = fsp.rename;
    t.mock.method(fsp, 'rename', async (...args: Parameters<typeof rename>) => {
      await rename(...args);
      files.sync.write('old/new', 'preserve');
    });
    await assert.rejects(plan.apply(), error => {
      assert(error instanceof Error && 'code' in error && 'applied' in error && 'failed' in error);
      assert.strictEqual(error.code, 'ERR_FS_BATCH_INCOMPLETE');
      assert.deepStrictEqual(error.applied, [plan.changes[0]]);
      assert(Object.isFrozen(error.applied));
      assert.strictEqual(error.failed, plan.changes[1]);
      assert(error.cause instanceof Error && 'code' in error.cause);
      assert.strictEqual(error.cause.code, 'ERR_FS_STALE_PLAN');
      return true;
    });
    assert.strictEqual(files.sync.read('old/new'), 'preserve');
    assert.strictEqual(files.sync.read('first'), 'published');
    assert.strictEqual(files.sync.exists('last'), false);
  });

  it('keeps the original error and cleans up a failed atomic replacement', async t => {
    await using files = await createTempFs();
    files.sync.write('target', 'old');
    const failure = Object.assign(new Error('write failed'), { code: 'ENOSPC' });
    const plan = files.sync.batch(b => {
      b.mkdir('created');
      b.write('target', 'new');
    });
    t.mock.method(fs, 'renameSync', () => { throw failure; });
    assert.throws(() => plan.apply(), {
      code: 'ERR_FS_BATCH_INCOMPLETE', applied: [plan.changes[0]], failed: plan.changes[1], cause: failure
    });
    assert.strictEqual(files.sync.read('target'), 'old');
    assert.deepStrictEqual(files.sync.readdir().sort((a, b) => a.localeCompare(b)), ['created', 'target']);
  });
});
