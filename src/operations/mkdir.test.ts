import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createFs } from '../index';
import { createFixtureTree, createTmpDir, fileSystemCases, removeFixtureTree } from '../test-utils';

const pfs = createFs();
const itUnix = process.platform === 'win32' ? it.skip : it;

describe('FileSystem', () => {
  describe('#mkdir', () => {
    let tmpDir = '';

    beforeEach(() => {
      tmpDir = createTmpDir();

      createFixtureTree({
        [path.join(tmpDir, 'tings.txt')]: {
          type: 'file',
          data: 'fixture content'
        }
      });
    });

    afterEach(() => {
      removeFixtureTree(tmpDir);
    });

    for (const { api, files, assertError } of fileSystemCases(pfs)) {
      it(`creates a directory and preserves its contents on a second call (${api})`, async () => {
        const target = path.join(tmpDir, 'fixture-path');
        const file = path.join(target, 'keep');

        await files.mkdir(target);

        assert(fs.statSync(target).isDirectory());
        fs.writeFileSync(file, 'original');

        await files.mkdir(target);

        assert.strictEqual(fs.readFileSync(file, 'utf8'), 'original');
      });

      it(`creates the current directory (${api})`, async () => {
        const target = path.join(tmpDir, 'fixture-path');

        await files.at(target).mkdir('.');

        assert(fs.statSync(target).isDirectory());
      });

      it(`reports ENOTDIR when a parent is a file (${api})`, async () => {
        const target = path.join(tmpDir, 'tings.txt', 'child');

        await assertError(() => files.mkdir(target), { code: 'ENOTDIR' });
      });
    }

    it('rejects when the requested directory is an existing file', async () => {
      await assert.rejects(pfs.mkdir(path.join(tmpDir, 'tings.txt')), { code: 'EEXIST' });
    });

    it('uses native creation modes and keeps existing parents intact', async () => {
      const files = createFs(tmpDir);
      const initial = files.sync.stat('.').mode;
      fs.mkdirSync(files.resolve('reference'));
      const expected = files.sync.stat('reference').mode & 0o777;

      await files.mkdir('async/child');
      files.sync.mkdir('sync/child');

      for (const dir of ['async', 'async/child', 'sync', 'sync/child']) {
        assert.strictEqual(files.sync.stat(dir).mode & 0o777, expected);
      }

      assert.strictEqual(files.sync.stat('.').mode, initial);
    });

    itUnix('applies the requested mode to all new directories', async () => {
      const parent = path.join(tmpDir, 'parent');
      const child = path.join(parent, 'child');
      const previousMode = fs.statSync(tmpDir).mode;

      await pfs.mkdir(child, { umask: 0o000 });

      assert.strictEqual(fs.statSync(child).mode & 0o777, 0o777);
      assert.strictEqual(fs.statSync(parent).mode & 0o777, 0o777);
      assert.strictEqual(fs.statSync(tmpDir).mode, previousMode);
    });

    itUnix('keeps existing directory modes synchronously', () => {
      const parent = path.join(tmpDir, 'parent');
      const child = path.join(parent, 'child');

      pfs.sync.mkdir(child, { umask: 0o000 });
      pfs.sync.mkdir(parent, { umask: 0o077 });

      assert.strictEqual(fs.statSync(parent).mode & 0o777, 0o777);
      assert.strictEqual(fs.statSync(child).mode & 0o777, 0o777);
    });
  });
});
