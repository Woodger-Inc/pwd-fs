import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import { describe, it, type TestContext } from 'node:test';
import { createMemoryFs, createTempFs } from '../index';
import { fileSystemCases } from '../test-utils';

const itUnix = process.platform === 'win32' ? it.skip : it;

/** Observe real descriptors just before fsync, or throw to simulate a storage failure. */
function observeSync(t: TestContext, check: (stats: fs.Stats) => void) {
  const open = fs.promises.open;
  t.mock.method(fs.promises, 'open', async (...args: Parameters<typeof open>) => {
    const handle = await open(...args);
    const sync = handle.sync.bind(handle);
    t.mock.method(handle, 'sync', async () => {
      check(fs.fstatSync(handle.fd));
      await sync();
    });
    return handle;
  });
  const sync = fs.fsyncSync;
  t.mock.method(fs, 'fsyncSync', (fd: number) => {
    check(fs.fstatSync(fd));
    sync(fd);
  });
}

describe('Durable writes', () => {
  it('syncs the complete file before linking and new directories after cleanup', async t => {
    await using files = await createTempFs();
    const calls: (string | number)[] = [];
    let dir: string;
    observeSync(t, stats => {
      if (stats.isDirectory()) {
        assert.deepStrictEqual(files.sync.readdir(dir), ['events']);
        calls.push(stats.ino);
      }
      else {
        assert.strictEqual(stats.size, 4);
        assert.strictEqual(files.sync.exists(dir + '/events'), false);
        calls.push('file');
      }
    });

    const options = { atomic: true, durable: true, parents: true, flag: 'wx' } as const;
    for (const { files: context, api } of fileSystemCases(files)) {
      dir = api + '/nested';
      const file = dir + '/events';
      assert.strictEqual(await context.writeJsonLines(file, [1, 2], options), 'written');
      const parents = process.platform === 'win32' ? [] : [dir, api, '.'];
      assert.deepStrictEqual(calls.splice(0), ['file', ...parents.map(p => files.sync.stat(p).ino)]);
      assert.strictEqual(files.sync.read(file), '1\n2\n');
    }
  });

  it('keeps syncing opt-in and forwards it through direct writes and updates', async t => {
    await using files = await createTempFs();
    const calls: string[] = [];
    observeSync(t, stats => calls.push(stats.isDirectory() ? 'directory' : 'file'));
    const expected = process.platform === 'win32' ? ['file'] : ['file', 'directory'];
    for (const { files: context, api } of fileSystemCases(files)) {
      await context.write(api, '1', { atomic: true });
      assert.deepStrictEqual(calls, []);
      await context.write(api, '2', { flag: 'a', durable: true });
      assert.strictEqual(files.sync.read(api), '12');
      assert.deepStrictEqual(calls.splice(0), expected);
      await context.update(api, text => text + '3', { durable: true });
      assert.deepStrictEqual(calls.splice(0), expected);
      await context.updateJson(api, Number, number => number + 1, { atomic: true, durable: true });
      assert.deepStrictEqual(calls.splice(0), expected);
      assert.strictEqual(files.sync.read(api), '124');
    }
  });

  it('flushes once per append after all chunks or JSON records and their separators', async t => {
    await using files = await createTempFs();
    const calls: (number | string)[] = [];
    observeSync(t, stats => calls.push(stats.isDirectory() ? 'directory' : stats.size));
    const directories = process.platform === 'win32' ? [] : ['directory'];
    for (const { files: context, api } of fileSystemCases(files)) {
      await context.append(api, '1');
      assert.deepStrictEqual(calls, []);
      const result = api === 'async'
        ? await context.append(api, ['2', '3'], { durable: true })
        : context.append(api, '23', { durable: true });
      assert.strictEqual(result, 'written');
      assert.deepStrictEqual(calls.splice(0), [3, ...directories]);
      assert.strictEqual(await context.appendJsonLines(api, [4, 5], { durable: true }), 'written');
      assert.deepStrictEqual(calls.splice(0), [8, ...directories]);
      assert.strictEqual(files.sync.read(api), '123\n4\n5\n');
    }
  });

  it('reports an appended batch as published when its file sync fails', async t => {
    await using files = await createTempFs();
    const cause = Object.assign(new Error('sync failed'), { code: 'EIO' });
    observeSync(t, () => { throw cause; });
    for (const { files: context, api, assertError } of fileSystemCases(files)) {
      const expected = {
        name: 'WriteFinalizationError', phase: 'file-sync', published: true,
        path: files.resolve(api), code: 'EIO', cause
      };
      await assertError(() => context.appendJsonLines(api, [1, 2], { durable: true }), expected);
      assert.strictEqual(files.sync.read(api), '1\n2\n');
    }
  });

  it('syncs the complete copy before replacement and all newly created names after publication', async t => {
    await using root = await createTempFs();
    root.sync.write('source', 'bytes');
    const calls: (string | number)[] = [];
    let dest: string;
    observeSync(t, stats => {
      if (stats.isDirectory()) {
        assert.strictEqual(root.sync.read(dest), 'bytes');
        calls.push(stats.ino);
      }
      else {
        assert.strictEqual(stats.size, 5);
        calls.push(root.sync.readIfExists(dest) ?? 'missing');
      }
    });
    for (const { files, api } of fileSystemCases(root)) {
      const dir = api + '/new';
      dest = dir + '/source';
      const dirs = process.platform === 'win32' ? [] : [dir, api, '.'];
      await files.copyTo('source', dest, { atomic: true, durable: true, parents: true });
      assert.deepStrictEqual(calls.splice(0), ['missing', ...dirs.map(d => root.sync.stat(d).ino)]);
      const parent = process.platform === 'win32' ? [] : [root.sync.stat(dir).ino];
      root.sync.write(dest, 'before');
      await files.copyInto('source', dir, { overwrite: true, atomic: true, durable: true });
      assert.deepStrictEqual(calls.splice(0), ['before', ...parent]);
      await files.copyTo('source', dest, { overwrite: true, durable: true });
      assert.deepStrictEqual(calls.splice(0), ['bytes', ...parent]);
    }
  });

  it('distinguishes a failed copy flush from a failure after rename', async t => {
    await using root = await createTempFs();
    root.sync.write('src', 'new');
    const cause = Object.assign(new Error('sync failed'), { code: 'EIO' });
    let published = false;
    observeSync(t, stats => {
      if (stats.isDirectory() === published) throw cause;
    });
    const options = { atomic: true, durable: true, overwrite: true };
    for (published of process.platform === 'win32' ? [false] : [false, true]) {
      const expected = {
        name: 'WriteFinalizationError', phase: published ? 'directory-sync' : 'file-sync',
        published, code: 'EIO', path: root.resolve('dest'), cause
      };
      for (const { files, assertError } of fileSystemCases(root)) {
        root.sync.write('dest', 'old');
        await assertError(() => files.copyTo('src', 'dest', options), expected);
        assert.strictEqual(root.sync.read('dest'), published ? 'new' : 'old');
        assert.deepStrictEqual(root.sync.readdir().sort(), ['dest', 'src']);
      }
    }
  });

  it('leaves an identical destination alone even when a stream needs staging', async t => {
    await using files = await createTempFs();
    files.sync.write('text', '1');
    files.sync.write('lines', '1\n');
    const { ino } = files.sync.stat('lines');
    const options = { atomic: true, durable: true, ifChanged: true };
    const calls: fs.Stats[] = [];
    observeSync(t, stats => calls.push(stats));
    for (const { files: context } of fileSystemCases(files)) {
      assert.strictEqual(await context.writeJson('text', 1, options), 'unchanged');
      assert.strictEqual(calls.length, 0);
      assert.strictEqual(await context.writeJsonLines('lines', [1], options), 'unchanged');
      assert.strictEqual(calls.length, 1);
      const staged = calls.pop();
      assert(staged && staged.isFile());
      assert.notStrictEqual(staged.ino, ino);
      assert.strictEqual(files.sync.stat('lines').ino, ino);
    }
  });

  it('reports file sync failures before replacement and after direct output', async t => {
    await using files = await createTempFs();
    const cause = Object.assign(new Error('sync failed'), { code: 'EIO' });
    observeSync(t, () => { throw cause; });
    for (const { files: context, assertError } of fileSystemCases(files)) {
      files.sync.write('data', 'before');
      for (const atomic of [true, false]) {
        const expected = {
          name: 'WriteFinalizationError', phase: 'file-sync', published: !atomic,
          path: files.resolve('data'), code: 'EIO', cause
        };
        await assertError(() => context.writeJson('data', 42, { atomic, durable: true }), expected);
        assert.strictEqual(files.sync.read('data'), atomic ? 'before' : '42');
        assert.deepStrictEqual(files.sync.readdir(), ['data']);
      }
    }
  });

  it('rejects an invalid encoding before opening a destination for direct output', async () => {
    await using files = await createTempFs();
    files.sync.write('data', 'original');
    for (const { files: context, assertError } of fileSystemCases(files)) {
      const options = { durable: true, encoding: 'invalid' } as const;
      // @ts-expect-error JavaScript callers can supply unsupported encodings.
      await assertError(() => context.write('data', 'new', options), { code: 'ERR_INVALID_ARG_VALUE' });
      assert.strictEqual(files.sync.read('data'), 'original');
    }
  });

  it('checks cancellation again between syncing a temporary file and publishing it', async t => {
    await using files = await createTempFs();
    const controller = new AbortController();
    observeSync(t, () => controller.abort());
    const options = { atomic: true, durable: true, signal: controller.signal };
    await assert.rejects(files.write('new', ['one', 'two'], options), { name: 'AbortError' });
    assert.deepStrictEqual(files.sync.readdir(), []);
  });

  itUnix('reports a directory sync failure after replacement and preserves the new file', async t => {
    await using files = await createTempFs();
    const cause = Object.assign(new Error('unsupported directory sync'), { code: 'EINVAL' });
    observeSync(t, stats => {
      if (stats.isDirectory()) throw cause;
    });
    const expected = {
      name: 'WriteFinalizationError', phase: 'directory-sync', published: true,
      path: files.resolve('data'), code: 'EINVAL', cause
    };
    for (const { files: context, assertError } of fileSystemCases(files)) {
      files.sync.write('data', 'before');
      await assertError(() => context.update('data', () => 'after', {
        atomic: true, durable: true
      }), expected);
      assert.strictEqual(files.sync.read('data'), 'after');
      assert.deepStrictEqual(files.sync.readdir(), ['data']);
    }
  });

  itUnix('syncs the target directory when a direct write follows a dangling link', async t => {
    await using files = await createTempFs();
    files.sync.mkdir('dir');
    fs.symlinkSync('dir/file', files.resolve('alias'));
    const dirs: number[] = [];
    observeSync(t, stats => {
      if (stats.isDirectory()) dirs.push(stats.ino);
    });
    for (const { files: context } of fileSystemCases(files)) {
      await context.write('alias', 'data', { durable: true });
      assert.deepStrictEqual(dirs.splice(0), [files.sync.stat('dir').ino]);
      files.sync.remove('dir/file');
    }
  });

  it('rejects invalid options and volatile storage before side effects', async () => {
    const files = createMemoryFs({ original: '1' });
    const options = { durable: true, atomic: true, parents: true };
    const records = { [Symbol.iterator]: () => assert.fail('Unexpected iteration') };
    const fail = () => assert.fail('Unexpected transformation');
    for (const { files: context, assertError } of fileSystemCases(files)) {
      const expected = { code: 'ENOTSUP', path: files.resolve('new/data') };
      await assertError(() => context.writeJsonLines('new/data', records, options), expected);
      await assertError(() => context.append('new/data', 'text', options), expected);
      await assertError(() => context.appendJsonLines('new/data', records, options), expected);
      await assertError(() => context.copyTo('original', 'new/data', options), expected);
      await assertError(() => context.update('original', fail, options), { code: 'ENOTSUP' });
      await assertError(() => context.updateJson('original', Number, fail, options), { code: 'ENOTSUP' });
      // @ts-expect-error JavaScript callers can pass a string in place of a boolean.
      await assertError(() => context.write('original', '2', { durable: 'false' }), { name: 'TypeError' });
    }
    assert.strictEqual(files.sync.exists('new'), false);
    assert.strictEqual(files.sync.read('original'), '1');
  });
});
