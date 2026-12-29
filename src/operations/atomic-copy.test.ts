import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createTempFs } from '../index';
import { fileSystemCases } from '../test-utils';

const itUnix = process.platform === 'win32' ? it.skip : it;

describe('Atomic file copies', () => {
  it('applies link selection and filters to the final name before creating any parents', async () => {
    await using root = await createTempFs();
    root.sync.write('source', 'bytes');
    root.sync.symlink('source', 'alias');
    const options = { atomic: true, parents: true, overwrite: true };
    for (const { files, api, assertError } of fileSystemCases(root)) {
      const dest = path.join(api, 'file');
      await files.copyTo('alias', dest, { ...options, symlinks: 'skip' });
      await files.copyTo('source', dest, { ...options, exclude: ['source'] });
      await files.copyTo('source', dest, { ...options, filter: () => false });
      await assertError(() => files.copyTo('alias', dest, options), { code: 'ENOTSUP' });
      assert.strictEqual(root.sync.exists(api), false);

      let calls = 0;
      await files.copyTo('alias', dest, {
        ...options, symlinks: 'follow',
        filter(source, target) {
          assert.strictEqual(source, root.resolve('alias'));
          assert.strictEqual(target, root.resolve(dest));
          calls++;
          return true;
        }
      });
      assert.strictEqual(calls, 1);
      assert.strictEqual(root.sync.isSymlink(dest), false);
      assert.strictEqual(root.sync.read(dest), 'bytes');
    }
  });

  it('rejects unsupported sources, destination links and directory replacement without mutation', async () => {
    await using root = await createTempFs();
    root.sync.write('src', 'new');
    root.sync.write('dir/file', 'old', { parents: true });
    root.sync.symlink('dir/file', 'link');
    const options = { atomic: true, overwrite: true };
    for (const { files, assertError } of fileSystemCases(root)) {
      for (const settings of [options, { durable: true, overwrite: true }]) {
        await assertError(() => files.copyTo('dir', 'src', settings), { code: 'ENOTSUP' });
      }
      for (const dest of ['dir', 'link']) {
        await assertError(() => files.copyTo('src', dest, options), { code: 'ERR_FS_ATOMIC_TARGET' });
      }
      await assertError(() => files.copyTo('src', 'link', { atomic: true }), { code: 'EEXIST' });
      await assertError(() => files.copyTo('link', 'dir/file', { ...options, symlinks: 'follow' }), {
        code: 'ERR_FS_PATH_OVERLAP'
      });
      await assertError(() => files.at('dir').copyTo('../src', '.', options), { code: 'ERR_FS_PROTECTED_PATH' });
    }
    assert.strictEqual(root.sync.read('src'), 'new');
    assert.strictEqual(root.sync.isSymlink('link'), true);
    assert.strictEqual(root.sync.read('dir/file'), 'old');
  });

  it('rechecks a source changed by the filter and rejects invalid flags before replacement', async () => {
    await using root = await createTempFs();
    root.sync.write('dest', 'old');
    for (const { files, api, assertError } of fileSystemCases(root)) {
      root.sync.write(api, 'new');
      // @ts-expect-error JavaScript callers may pass strings.
      await assertError(() => files.copyTo(api, 'dest', { atomic: 'false', overwrite: true }), { name: 'TypeError' });
      // @ts-expect-error JavaScript callers may pass strings.
      await assertError(() => files.copyTo(api, 'dest', { durable: 'false', overwrite: true }), { name: 'TypeError' });
      await assertError(() => files.copyTo(api, 'dest', {
        atomic: true, overwrite: true,
        filter() {
          root.sync.remove(api);
          root.sync.mkdir(api);
          return true;
        }
      }), { code: 'ENOTSUP' });
      assert.strictEqual(root.sync.read('dest'), 'old');
    }
  });

  itUnix('uses source permissions and the copy mask instead of the previous destination mode', async () => {
    await using root = await createTempFs();
    root.sync.write('src', 'new');
    root.sync.chmod('src', 0o751);
    root.sync.write('reference', '', { mode: 0o751 });
    for (const { files, api } of fileSystemCases(root)) {
      root.sync.write(api, 'old', { mode: 0o600 });
      const options = { atomic: true, overwrite: true };
      await files.copyTo('src', api, options);
      assert.strictEqual(root.sync.stat(api).mode & 0o777, root.sync.stat('reference').mode & 0o777);
      await files.copyTo('src', api, { ...options, umask: 0o011 });
      assert.strictEqual(root.sync.stat(api).mode & 0o777, 0o740);
    }
  });

  it('keeps the old file and cleans up after a failure in the second block', async t => {
    await using root = await createTempFs();
    root.sync.write('src', Buffer.alloc(128 * 1024));
    root.sync.write('dest', 'old');
    const failure = Object.assign(new Error('read failed'), { code: 'EIO' });
    const open = fs.promises.open;
    t.mock.method(fs.promises, 'open', async (...args: Parameters<typeof open>) => {
      const handle = await open(...args);
      if (args[0] === root.resolve('src')) {
        const read = handle.read.bind(handle);
        let first = true;
        t.mock.method(handle, 'read', async (buffer: Buffer, offset: number, length: number) => {
          if (!first) throw failure;
          first = false;
          return read(buffer, offset, length, null);
        });
      }
      return handle;
    });
    const options = { atomic: true, overwrite: true };
    await assert.rejects(root.copyTo('src', 'dest', options), error => error === failure);
    const read = fs.readSync;
    let first = true;
    t.mock.method(fs, 'readSync', (fd: number, buffer: Buffer) => {
      if (!first) throw failure;
      first = false;
      return read(fd, buffer);
    }, { times: 2 });
    assert.throws(() => root.sync.copyTo('src', 'dest', options), error => error === failure);
    assert.strictEqual(root.sync.read('dest'), 'old');
    assert.deepStrictEqual(root.sync.readdir().sort(), ['dest', 'src']);
  });

  it('discards a completed temporary file when cancelled before publication', async t => {
    await using root = await createTempFs();
    root.sync.write('src', 'bytes');
    root.sync.write('dest', 'old');
    const controller = new AbortController();
    const open = fs.promises.open;
    t.mock.method(fs.promises, 'open', async (...args: Parameters<typeof open>) => {
      const handle = await open(...args);
      if (args[1] === 'wx') {
        const close = handle.close.bind(handle);
        t.mock.method(handle, 'close', async () => {
          await close();
          controller.abort();
        });
      }
      return handle;
    });
    await assert.rejects(root.copyTo('src', 'dest', {
      atomic: true, overwrite: true, signal: controller.signal
    }), { name: 'AbortError' });
    assert.strictEqual(root.sync.read('dest'), 'old');
    assert.deepStrictEqual(root.sync.readdir().sort(), ['dest', 'src']);
  });

  it('preserves a competing creation between the preflight check and exclusive publication', async t => {
    await using root = await createTempFs();
    root.sync.write('src', 'new');
    const link = fs.promises.link;
    const linkSync = fs.linkSync;
    t.mock.method(fs.promises, 'link', async (temp: string, dest: string) => {
      root.sync.write(dest, 'winner', { flag: 'wx' });
      await link(temp, dest);
    });
    t.mock.method(fs, 'linkSync', (temp: string, dest: string) => {
      root.sync.write(dest, 'winner', { flag: 'wx' });
      linkSync(temp, dest);
    });
    for (const { files, api, assertError } of fileSystemCases(root)) {
      await assertError(() => files.copyTo('src', api, { atomic: true }), { code: 'EEXIST' });
      assert.strictEqual(root.sync.read(api), 'winner');
    }
    assert.deepStrictEqual(root.sync.readdir().sort(), ['async', 'src', 'sync']);
  });

  it('publishes a closed sibling only after copying and ignores cancellation after rename', async t => {
    await using root = await createTempFs();
    root.sync.write('src', 'new');
    const controller = new AbortController();
    const dest = root.resolve('out/dest');
    root.sync.write(dest, 'old', { parents: true });
    const rename = fs.promises.rename;
    t.mock.method(fs.promises, 'rename', async (temp: string, target: string) => {
      assert.strictEqual(path.dirname(temp), path.dirname(dest));
      assert.strictEqual(target, dest);
      assert.strictEqual(root.sync.read(dest), 'old');
      assert.strictEqual(root.sync.read(temp), 'new');
      await rename(temp, target);
      controller.abort();
    });
    await root.copyTo('src', dest, { atomic: true, overwrite: true, signal: controller.signal });
    assert(controller.signal.aborted);
    assert.strictEqual(root.sync.read(dest), 'new');
    assert.deepStrictEqual(root.sync.readdir('out'), ['dest']);
  });
});
