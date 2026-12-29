import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import { Readable } from 'node:stream';
import { describe, it, type TestContext } from 'node:test';
import { createTempFs, WriteFinalizationError } from '../index';

/** Fail removal of a single staging name on each interface. Keep fixture cleanup operational. */
function failCleanup(t: TestContext) {
  const failure = Object.assign(new Error('removal failed'), { code: 'EIO' });
  t.mock.method(fs.promises, 'rm', async () => { throw failure; }, { times: 1 });
  t.mock.method(fs, 'rmSync', () => { throw failure; }, { times: 1 });
  return failure;
}

describe('Write finalization', () => {
  it('reports an exclusive publication even if removing the temporary name fails', async t => {
    await using files = await createTempFs();
    const failure = failCleanup(t);
    const options = { atomic: true, flag: 'wx' };
    function check(path: string) {
      return (error: unknown) => {
        assert(error instanceof WriteFinalizationError);
        assert.strictEqual(error.published, true);
        assert.strictEqual(error.phase, 'cleanup');
        assert.strictEqual(error.path, files.resolve(path));
        assert.strictEqual(error.code, 'EIO');
        assert.strictEqual(error.cause, failure);
        return true;
      };
    }

    await assert.rejects(files.write('async', 'complete', options), check('async'));
    assert.throws(() => files.sync.write('sync', 'complete', options), check('sync'));
    for (const file of ['async', 'sync']) {
      assert.strictEqual(files.sync.read(file), 'complete');
      await assert.rejects(files.write(file, 'retry', options), { code: 'EEXIST' });
    }
  });

  it('distinguishes cleanup of an unchanged staging file from publication', async t => {
    await using files = await createTempFs();
    files.sync.write('target', '1\n');
    const original = files.sync.stat('target').ino;
    failCleanup(t);
    const options = { atomic: true, ifChanged: true };
    const expected = { published: false, phase: 'cleanup', code: 'EIO', path: files.resolve('target') };
    await assert.rejects(files.writeJsonLines('target', [1], options), expected);
    assert.throws(() => files.sync.writeJsonLines('target', [1], options), expected);
    assert.strictEqual(files.sync.stat('target').ino, original);
  });

  it('preserves the original failure if discarding an incomplete file also fails', async t => {
    await using files = await createTempFs();
    failCleanup(t);
    const original = new Error('producer failed');
    function* broken() {
      yield 1;
      throw original;
    }
    const options = { atomic: true };
    await assert.rejects(files.writeJsonLines('result', broken(), options), error => error === original);
    assert.throws(() => files.sync.writeJsonLines('result', broken(), options), error => error === original);
    assert.strictEqual(files.sync.exists('result'), false);
  });

  it('reports a close failure before publication even without a native code', async t => {
    await using files = await createTempFs();
    const cause = new Error('close failed');
    const close = fs.closeSync;
    t.mock.method(fs, 'closeSync', (fd: number) => {
      close(fd);
      throw cause;
    }, { times: 1 });
    assert.throws(() => files.sync.write('new', 'data', { atomic: true, durable: true }), {
      name: 'WriteFinalizationError', path: files.resolve('new'), published: false,
      phase: 'close', code: 'ERR_FS_WRITE_FINALIZATION', cause
    });
    assert.deepStrictEqual(files.sync.readdir(), []);
  });

  it('keeps both failures if cleanup and directory sync fail after linking', {
    skip: process.platform === 'win32'
  }, async t => {
    await using files = await createTempFs();
    const cleanup = failCleanup(t);
    const failure = Object.assign(new Error('open failed'), { code: 'EACCES' });
    const open = fs.promises.open;
    t.mock.method(fs.promises, 'open', async (...args: Parameters<typeof open>) => {
      if (args[0] === files.pwd) throw failure;
      return open(...args);
    });
    const options = { atomic: true, durable: true, flag: 'wx' };
    await assert.rejects(files.write('new', Readable.from(['data']), options), error => {
      assert(error instanceof WriteFinalizationError);
      assert.strictEqual(error.phase, 'directory-sync');
      assert.strictEqual(error.published, true);
      assert.strictEqual(error.cause, failure);
      assert.strictEqual(error.cleanupError?.phase, 'cleanup');
      assert.strictEqual(error.cleanupError?.cause, cleanup);
      return true;
    });
    assert.strictEqual(files.sync.read('new'), 'data');
  });

  it('does not report cancellation after publishing the output of a Readable', async t => {
    await using files = await createTempFs();
    const controller = new AbortController();
    const rename = fs.promises.rename;
    t.mock.method(fs.promises, 'rename', async (from: string, to: string) => {
      await rename(from, to);
      controller.abort();
    });
    const options = { atomic: true, signal: controller.signal };
    assert.strictEqual(await files.write('log', Readable.from(['ready']), options), 'written');
    assert.strictEqual(files.sync.read('log'), 'ready');
  });
});
