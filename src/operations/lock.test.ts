import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createFs, createMemoryFs, createTempFs, type LockOptions } from '../index';

const fail = () => assert.fail('The callback must not run');

/** A separate Node.js process shares only the directory with the test. */
function runChild(directory: string, program: string) {
  const setup = `
    const { strict: assert } = require('node:assert');
    const files = require('pwd-fs').createFs(process.argv[1]);
  `;
  execFileSync(process.execPath, ['--input-type=commonjs', '-e', setup + program, directory], {
    timeout: 10000
  });
}

describe('FileSystem.withLock', () => {
  it('excludes another process until the callback finishes', async () => {
    await using files = await createTempFs();
    await files.withLock('count', async () => {
      await files.writeJson('count', 1, { atomic: true });
      runChild(files.pwd, `
        assert.throws(() => files.sync.withLock('count', () => assert.fail()), {
          code: 'ERR_FS_LOCK_BUSY'
        });
      `);
    });
    runChild(files.pwd, `
      files.sync.withLock('count', () => files.sync.updateJson('count', Number, n => n + 1));
    `);
    assert.strictEqual(files.sync.readJson('count'), 2);
    assert.deepStrictEqual(files.sync.readdir(), ['count']);
  });

  it('times out without taking over an abandoned lock or deleting its marker', async () => {
    await using files = await createTempFs();
    runChild(files.pwd, `
      files.sync.withLock('job', () => process.exit(0));
      assert.fail();
    `);
    const owner = files.sync.readdir('job.lock');
    assert.strictEqual(owner.length, 1);
    files.sync.utimes('job.lock', 1, 1);
    await assert.rejects(files.withLock('job', fail, { timeout: 20, retryInterval: 5 }), {
      code: 'ERR_FS_LOCK_TIMEOUT', path: files.resolve('job'), lockPath: files.resolve('job.lock')
    });
    assert.deepStrictEqual(files.sync.readdir('job.lock'), owner);
  });

  it('serializes concurrent read-modify-write callbacks across independent contexts', async () => {
    await using files = await createTempFs();
    await files.writeJson('count', 0);
    const options: LockOptions = { retryInterval: 5 };
    const tasks = Array.from({ length: 4 }, () => {
      const peer = createFs(files.pwd);
      return peer.withLock('count', async () => {
        const current = await peer.readJson('count', Number);
        await peer.writeJson('count', current + 1, { atomic: true });
        return current;
      }, options);
    });
    const results: number[] = await Promise.all(tasks);
    assert.deepStrictEqual(results.sort((a, b) => a - b), [0, 1, 2, 3]);
    assert.strictEqual(files.sync.readJson('count'), 4);
  });

  it('stops waiting with the original abort reason and leaves the owner alone', async () => {
    const files = createMemoryFs({ 'job.lock': null });
    const controller = new AbortController();
    const cause = new Error('cancelled');
    const waiting = files.withLock('job', fail, {
      signal: controller.signal, timeout: 60000, retryInterval: 60000
    });
    await setImmediate();
    controller.abort(cause);
    await assert.rejects(waiting, error => error === cause);
    assert(files.sync.isDirectory('job.lock'));
  });

  it('finishes an active callback after cancellation and keeps protecting its changes', async () => {
    const files = createMemoryFs();
    const controller = new AbortController();
    const result = await files.withLock('job', async () => {
      controller.abort();
      await setImmediate();
      assert(files.sync.isDirectory('job.lock'));
      return 'done';
    }, { signal: controller.signal });
    assert.strictEqual(result, 'done');
    assert.deepStrictEqual(files.sync.readdir(), []);
  });

  it('cleans up if marker creation fails before the callback can start', async t => {
    await using files = await createTempFs();
    const cause = Object.assign(new Error('out of space'), { code: 'ENOSPC' });
    const mkdir = fs.promises.mkdir;
    t.mock.method(fs.promises, 'mkdir', async (...args: Parameters<typeof mkdir>) => {
      if (args[0] !== files.resolve('job.lock')) throw cause;
      return mkdir(...args);
    });
    await assert.rejects(files.withLock('job', fail), error => error === cause);
    assert.deepStrictEqual(files.sync.readdir(), []);
  });

  it('checks cancellation after acquiring the lock and releases it without running the callback', async t => {
    await using files = await createTempFs();
    const controller = new AbortController();
    const mkdir = fs.promises.mkdir;
    t.mock.method(fs.promises, 'mkdir', async (...args: Parameters<typeof mkdir>) => {
      const result = await mkdir(...args);
      controller.abort();
      return result;
    });
    await assert.rejects(files.withLock('job', fail, { signal: controller.signal }), {
      name: 'AbortError'
    });
    assert.deepStrictEqual(files.sync.readdir(), []);
  });

  it('rejects reentry even inside a second lock and keeps independent volumes available', async () => {
    const files = createMemoryFs();
    const other = createMemoryFs();
    const busy = { code: 'ERR_FS_LOCK_BUSY' };
    await files.withLock('job', () => files.withLock('nested', async () => {
      await assert.rejects(files.at('.').withLock('job', fail), busy);
      assert.strictEqual(await other.withLock('job', () => 1), 1);
    }));
    files.sync.withLock('job', () => {
      assert.throws(() => files.sync.withLock('job', fail), busy);
      assert.strictEqual(other.sync.withLock('job', () => 2), 2);
    });
  });

  it('allows a task scheduled in a callback to acquire the same name after release', async () => {
    const files = createMemoryFs();
    const start = Promise.withResolvers<void>();
    const { next } = await files.withLock('job', () => ({
      next: start.promise.then(() => files.withLock('job', () => 42))
    }));
    start.resolve();
    assert.strictEqual(await next, 42);
  });

  it('releases after callback errors and rejects a promise from a synchronous callback', async () => {
    await using files = await createTempFs();
    const cause = new Error('callback failed');
    await assert.rejects(files.withLock('job', () => Promise.reject(cause)), e => e === cause);
    assert.throws(() => files.sync.withLock('job', () => { throw cause; }), e => e === cause);
    // @ts-expect-error A blocking callback must finish before the method returns.
    assert.throws(() => files.sync.withLock('job', () => Promise.reject(cause)), TypeError);
    assert.deepStrictEqual(files.sync.readdir(), []);
  });

  it('keeps both failures if a callback loses its lock and throws', async () => {
    const files = createMemoryFs();
    const cause = new Error('failed while locked');
    await assert.rejects(files.withLock('job', async () => {
      await files.remove('job.lock', { recursive: true });
      throw cause;
    }), error => {
      assert(error instanceof SuppressedError);
      assert.strictEqual(error.suppressed, cause);
      const cleanup: unknown = error.error;
      assert(cleanup instanceof Error && 'code' in cleanup);
      assert.strictEqual(cleanup.code, 'ERR_FS_LOCK_LOST');
      return true;
    });
  });

  it('leaves a replacement symlink and the renamed directory untouched', async () => {
    await using files = await createTempFs();
    assert.throws(() => files.sync.withLock('job', () => {
      files.sync.rename('job.lock', 'saved');
      files.sync.symlink('saved', 'job.lock');
    }), { code: 'ERR_FS_LOCK_LOST' });
    assert(files.sync.isSymlink('job.lock'));
    assert.strictEqual(files.sync.readdir('saved').length, 1);
  });

  it('validates before creating parents and propagates missing parent errors', async () => {
    const files = createMemoryFs();
    const name = 'new/job';
    const aborted = { signal: AbortSignal.abort(), parents: true };
    await assert.rejects(files.withLock(name, fail, aborted), { name: 'AbortError' });
    assert.throws(() => files.sync.withLock(name, fail, aborted), { name: 'AbortError' });
    for (const options of [{ timeout: -1 }, { timeout: 1.5 }, { retryInterval: 0 },
      { retryInterval: 2147483648 }]) {
      await assert.rejects(files.withLock(name, fail, { ...options, parents: true }), RangeError);
    }
    // @ts-expect-error JavaScript callers may pass a non-function.
    await assert.rejects(files.withLock(name, null, { parents: true }), TypeError);
    await assert.rejects(files.withLock(name, fail), { code: 'ENOENT' });
    assert.throws(() => files.sync.withLock(name, fail), { code: 'ENOENT' });
    files.sync.withLock(name, () => files.sync.write(name, 'ok'), { parents: true });
    assert.strictEqual(files.sync.read(name), 'ok');
  });
});
