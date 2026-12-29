import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createTempFs } from '../index';
import { fileSystemCases } from '../test-utils';
import * as content from './content';

describe('Directory size and duplicate files', () => {
  it('selects hard-link names in the returned path order when scanning a parent', async () => {
    await using root = await createTempFs();
    root.sync.write('a/local', 'bytes', { parents: true });
    root.sync.link('a/local', 'other');
    root.sync.write('copy', 'bytes');
    for (const { files } of fileSystemCases(root.at('a'))) {
      assert.deepStrictEqual(await files.findDuplicates('..'), [
        { size: 5, paths: [path.join('..', 'copy'), path.join('..', 'other')] }
      ]);
    }
  });

  it('requires a directory and skips dangling links inside it', async () => {
    await using root = await createTempFs();
    root.sync.mkdir('tree');
    root.sync.write('file', 'data');
    root.sync.symlink('tree', 'link');
    root.sync.symlink('file', 'tree/dangling');
    root.sync.rename('file', 'moved');

    for (const { files, assertError } of fileSystemCases(root)) {
      assert.strictEqual(await files.directorySize('tree'), 0);
      assert.deepStrictEqual(await files.findDuplicates('tree'), []);
      for (const dir of ['missing', 'moved', 'link']) {
        const expected = { code: dir === 'missing' ? 'ENOENT' : 'ENOTDIR', path: root.resolve(dir) };
        await assertError(() => files.directorySize(dir), expected);
        await assertError(() => files.findDuplicates(dir), expected);
      }
    }
  });

  it('validates scan settings and cancellation before accessing a missing directory', async () => {
    await using root = await createTempFs();
    const signal = AbortSignal.abort();
    for (const { files, assertError } of fileSystemCases(root)) {
      for (const minSize of [-1, 0.1, NaN, Number.MAX_SAFE_INTEGER + 1]) {
        await assertError(() => files.findDuplicates('missing', { minSize }), { name: 'RangeError' });
      }
      await assertError(() => files.findDuplicates('missing', { signal }), { name: 'AbortError' });
      await assertError(() => files.directorySize('missing', { signal }), { name: 'AbortError' });
    }
    await assert.rejects(root.findDuplicates('missing', { concurrency: 0 }), RangeError);
    await assert.rejects(root.directorySize('missing', { concurrency: 1.5 }), RangeError);
  });

  it('never opens a file for sizing or a file with no eligible peer for hashing', async t => {
    await using root = await createTempFs();
    root.sync.write('small', 'x');
    root.sync.write('another', 'x');
    root.sync.write('unique', 'xx');
    root.sync.write('original', 'xxx');
    root.sync.link('original', 'alias');
    const open = t.mock.method(fs.promises, 'open');
    const openSync = t.mock.method(fs, 'openSync');

    for (const { files } of fileSystemCases(root)) {
      assert.strictEqual(await files.directorySize(), 7);
      assert.deepStrictEqual(await files.findDuplicates('.', { minSize: 2 }), []);
    }
    assert.strictEqual(open.mock.callCount(), 0);
    assert.strictEqual(openSync.mock.callCount(), 0);
  });

  it('distinguishes adjacent 64-bit file IDs and rejects unsafe totals', async t => {
    await using root = await createTempFs();
    root.sync.write('large', 'x');
    root.sync.write('small', 'x');
    const lstat = fs.lstatSync;
    const large = root.resolve('large');
    function metadata(file: string) {
      const stats = lstat(file, { bigint: true });
      if (stats.isFile()) {
        stats.nlink = 2n;
        stats.ino = 2n ** 53n + (file === large ? 0n : 1n);
        stats.size = file === large ? BigInt(Number.MAX_SAFE_INTEGER) : 1n;
      }
      return stats;
    }
    t.mock.method(fs, 'lstatSync', metadata);
    t.mock.method(fs.promises, 'lstat', async (file: string) => metadata(file));
    for (const { files, assertError } of fileSystemCases(root)) {
      assert.strictEqual(await files.directorySize('.', { exclude: ['small'] }), Number.MAX_SAFE_INTEGER);
      await assertError(() => files.directorySize(), { name: 'RangeError' });
    }
  });

  it('separates byte groups even when the digest step reports a single value', async t => {
    await using root = await createTempFs();
    const bytes = Buffer.alloc(64 * 1024 + 1);
    for (const [index, names] of [['b', 'c'], ['z'], ['d', 'a']].entries()) {
      bytes[bytes.length - 1] = index;
      for (const file of names) root.sync.write(file, bytes);
    }
    t.mock.method(content, 'hash', async () => 'same');
    t.mock.method(content, 'hashSync', () => 'same');
    for (const { files } of fileSystemCases(root)) {
      assert.deepStrictEqual(await files.findDuplicates(), [
        { size: bytes.length, paths: ['a', 'd'] },
        { size: bytes.length, paths: ['b', 'c'] }
      ]);
    }
  });

  it('limits simultaneous hashes and compares only matching digests', async t => {
    await using root = await createTempFs();
    for (const file of ['a', 'b', 'c', 'd', 'e']) root.sync.write(file, file === 'c' ? 'a' : file);
    const hash = content.hash;
    let active = 0;
    let peak = 0;
    t.mock.method(content, 'hash', async (...args: Parameters<typeof hash>) => {
      peak = Math.max(peak, ++active);
      await setImmediate();
      const digest = await hash(...args);
      active--;
      return digest;
    });
    const compare = t.mock.method(content, 'equals');
    assert.deepStrictEqual(await root.findDuplicates('.', { concurrency: 2 }), [
      { size: 1, paths: ['a', 'c'] }
    ]);
    assert.strictEqual(peak, 2);
    assert.strictEqual(compare.mock.callCount(), 1);
  });

  it('stops scheduling hashes on failure and waits for the other active read', async t => {
    await using root = await createTempFs();
    for (const file of ['a', 'b', 'c']) root.sync.write(file, 'same');
    const denied = Object.assign(new Error('denied'), { code: 'EACCES' });
    let started = 0;
    let finished = false;
    t.mock.method(content, 'hash', async () => {
      if (++started === 1) throw denied;
      await setImmediate();
      finished = true;
      return 'same';
    });
    await assert.rejects(root.findDuplicates('.', { concurrency: 2 }), error => error === denied);
    assert.strictEqual(started, 2);
    assert(finished);
  });

  it('stops hashing on cancellation', async t => {
    await using root = await createTempFs();
    root.sync.write('a', 'equal');
    root.sync.write('b', 'equal');
    const controller = new AbortController();
    const { signal } = controller;
    const compare = t.mock.method(content, 'equals');
    const hashes = t.mock.method(content, 'hash', async () => {
      controller.abort();
      return 'same';
    });
    await assert.rejects(root.findDuplicates('.', { signal, concurrency: 1 }), { name: 'AbortError' });
    assert.strictEqual(hashes.mock.callCount(), 1);
    assert.strictEqual(compare.mock.callCount(), 0);
  });

  it('forwards cancellation to a byte comparison and closes its open file', async t => {
    await using root = await createTempFs();
    root.sync.write('a', 'same');
    root.sync.write('b', 'same');
    const controller = new AbortController();
    const open = fs.promises.open;
    t.mock.method(content, 'hash', async () => 'same');
    const reads = t.mock.method(fs.promises, 'open', async (file: string, flags: string) => {
      const handle = await open(file, flags);
      controller.abort();
      return handle;
    });
    await assert.rejects(root.findDuplicates('.', { signal: controller.signal }), { name: 'AbortError' });
    assert.strictEqual(reads.mock.callCount(), 1);
    const handle = await reads.mock.calls[0]?.result;
    assert.strictEqual(handle?.fd, -1);
  });
});
