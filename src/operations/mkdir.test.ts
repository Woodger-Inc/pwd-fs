import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createFs } from '../index';
import { createTmpDir, createFixtureTree, removeFixtureTree } from '../test-utils';

describe('FileSystem', () => {
  describe('#mkdir', () => {
    let tmpDir = '';
    let pfs = createFs();

    beforeEach(() => {
      tmpDir = createTmpDir();
      pfs = createFs();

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

    it('creates directories in the working directory', async () => {
      const resourceName = 'fixture-path';
      const target = path.join(tmpDir, resourceName);

      await pfs.mkdir(target);
      const exist = fs.existsSync(target);

      assert(exist);
    });

    it('creates the current directory', async () => {
      const resourceName = 'fixture-path';
      const target = path.join(tmpDir, resourceName);
      const nextPfs = createFs(target);

      await nextPfs.mkdir('.');
      const exist = fs.existsSync(target);

      assert(exist);
    });

    it('succeeds when the directory already exists', async () => {
      const resourceName = 'fixture-path';
      const target = path.join(tmpDir, resourceName);

      for (let i = 2; i; i--) {
        await pfs.mkdir(target);
      }

      const exist = fs.existsSync(target);

      assert(exist);
    });

    it('rejects when the requested directory is an existing file', async () => {
      await assert.rejects(pfs.mkdir(path.join(tmpDir, 'tings.txt')), { code: 'EEXIST' });
    });

    it('uses the native creation permissions by default and leaves existing parents intact', async () => {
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

    it('applies the requested mode to all new directories on Unix', { skip: process.platform === 'win32' }, async () => {
      const parent = path.join(tmpDir, 'parent');
      const child = path.join(parent, 'child');
      const previousMode = fs.statSync(tmpDir).mode;

      await pfs.mkdir(child, { umask: 0o000 });

      assert.strictEqual(fs.statSync(child).mode & 0o777, 0o777);
      assert.strictEqual(fs.statSync(parent).mode & 0o777, 0o777);
      assert.strictEqual(fs.statSync(tmpDir).mode, previousMode);
    });

    it('rejects when creating a directory below a file', async () => {
      const resourceName = 'fixture-path';

      await assert.rejects(async () => {
        await pfs.mkdir(path.join(tmpDir, 'tings.txt', resourceName));
      });
    });

    it('creates directories in the working directory synchronously', () => {
      const resourceName = 'fixture-path';
      const target = path.join(tmpDir, resourceName);

      pfs.sync.mkdir(target);

      const exist = fs.existsSync(target);

      assert(exist);
    });

    it('creates the current directory synchronously', () => {
      const resourceName = 'fixture-path';
      const target = path.join(tmpDir, resourceName);
      const nextPfs = createFs(target);

      nextPfs.sync.mkdir('.');

      const exist = fs.existsSync(target);

      assert(exist);
    });

    it('succeeds when the directory already exists synchronously', () => {
      const resourceName = 'fixture-path';
      const target = path.join(tmpDir, resourceName);

      for (let i = 2; i; i--) {
        pfs.sync.mkdir(target);
      }

      const exist = fs.existsSync(target);

      assert(exist);
    });

    it('keeps existing directory modes synchronously on Unix', { skip: process.platform === 'win32' }, () => {
      const parent = path.join(tmpDir, 'parent');
      const child = path.join(parent, 'child');

      pfs.sync.mkdir(child, { umask: 0o000 });
      pfs.sync.mkdir(parent, { umask: 0o077 });

      assert.strictEqual(fs.statSync(parent).mode & 0o777, 0o777);
      assert.strictEqual(fs.statSync(child).mode & 0o777, 0o777);
    });

    it('throws when creating a directory below a file synchronously', () => {
      const resourceName = 'fixture-path';

      assert.throws(() => {
        pfs.sync.mkdir(path.join(tmpDir, 'tings.txt', resourceName));
      });
    });
  });
});
