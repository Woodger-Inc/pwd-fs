import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { describe, it, type TestContext } from 'node:test';
import { createTempFs } from '../index';
import { fileSystemCases } from '../test-utils';

/** Simulate only the cross-volume boundary. Publication and all I/O use the real filesystem. */
function crossDevice(t: TestContext) {
  const error = Object.assign(new Error('Different devices'), { code: 'EXDEV' });
  t.mock.method(fsp, 'rename', async () => { throw error; }, { times: 1 });
  t.mock.method(fs, 'renameSync', () => { throw error; }, { times: 1 });
}

describe('FileSystem.move', () => {
  it('protects sources and existing targets and creates parents only on request', async () => {
    await using root = await createTempFs();
    for (const { api, files, assertError } of fileSystemCases(root)) {
      const dir = files.at(api);
      await dir.mkdir();
      await dir.write('src', 'data');
      await dir.write('dest', 'keep');
      const original = await dir.stat('src');
      await assertError(() => dir.move('src', 'dest'), { code: 'EEXIST' });
      await assertError(() => dir.move('src', 'out/file'), { code: 'ENOENT' });
      await assertError(() => dir.move('.', '../other'), { code: 'ERR_FS_PROTECTED_PATH' });
      await assertError(() => dir.move('src', 'src/sub'), { code: 'ERR_FS_PATH_OVERLAP' });
      await assertError(() => dir.move('src', 'out/file', {
        parents: true, signal: AbortSignal.abort()
      }), { name: 'AbortError' });
      assert.strictEqual(await dir.exists('out'), false);
      assert.strictEqual(await dir.read('dest'), 'keep');
      await dir.move('src', 'dest', { overwrite: true });
      await dir.move('dest', 'out/file', { parents: true });
      assert.strictEqual(await dir.read('out/file'), 'data');
      assert.strictEqual((await dir.stat('out/file')).ino, original.ino);
    }
  });

  it('rejects aliases into the source before creating any directories', async () => {
    await using root = await createTempFs();
    root.sync.mkdir('src');
    root.sync.symlink('src', 'alias');
    for (const { files, assertError } of fileSystemCases(root)) {
      await assertError(() => files.move('src', 'alias/new/out', { parents: true }), {
        code: 'ERR_FS_PATH_OVERLAP'
      });
    }
    assert.deepStrictEqual(root.sync.readdir('src'), []);
  });

  it('stages a complete tree on EXDEV and preserves link text in both interfaces', async t => {
    await using root = await createTempFs();
    crossDevice(t);
    for (const { api, files } of fileSystemCases(root)) {
      const dir = files.at(api);
      await dir.mkdir('src/nested');
      await dir.write('src/nested/file', 'data');
      await dir.symlink('src/nested/file', 'src/link');
      const link = await dir.readlink('src/link');
      await dir.move('src', 'dest');
      assert.strictEqual(await dir.read('dest/nested/file'), 'data');
      assert.strictEqual(await dir.readlink('dest/link'), link);
      assert.deepStrictEqual(await dir.readdir(), ['dest']);
    }
  });

  it('leaves both originals intact on a failed publication and removes staging files', async t => {
    await using files = await createTempFs();
    files.sync.write('source', 'new');
    files.sync.write('target', 'old');
    const failure = Object.assign(new Error('Publication failed'), { code: 'EACCES' });
    t.mock.method(fsp, 'rename', async (file: string) => {
      if (file === files.resolve('source')) throw Object.assign(new Error(), { code: 'EXDEV' });
      throw failure;
    });
    await assert.rejects(files.move('source', 'target', { overwrite: true }), e => e === failure);
    assert.strictEqual(files.sync.read('source'), 'new');
    assert.strictEqual(files.sync.read('target'), 'old');
    assert.strictEqual(files.sync.readdir().length, 2);
  });

  it('rejects invalid controls and a changed source before staging a fallback', async t => {
    await using files = await createTempFs();
    files.sync.write('source', 'initial');
    await assert.rejects(files.move('source', 'parent/out', {
      concurrency: 0, parents: true
    }), RangeError);
    t.mock.method(fsp, 'rename', async () => {
      files.sync.write('source', 'replacement');
      throw Object.assign(new Error(), { code: 'EXDEV' });
    });
    await assert.rejects(files.move('source', 'out'), { code: 'ERR_FS_MOVE_CHANGED' });
    assert.deepStrictEqual(files.sync.readdir(), ['source']);
    assert.strictEqual(files.sync.read('source'), 'replacement');
  });

  it('reports a published copy separately from a failure to remove the source', async t => {
    await using files = await createTempFs();
    files.sync.write('source', 'new');
    crossDevice(t);
    const cause = Object.assign(new Error(), { code: 'EPERM' });
    t.mock.method(fs, 'unlinkSync', () => { throw cause; }, { times: 1 });
    assert.throws(() => files.sync.move('source', 'target'), {
      code: 'ERR_FS_MOVE_INCOMPLETE', cause, dest: files.resolve('target')
    });
    assert.strictEqual(files.sync.read('source'), 'new');
    assert.strictEqual(files.sync.read('target'), 'new');
  });
});
