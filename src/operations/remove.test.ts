import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createFs } from '../index';
import { assertFileChild, createTmpDir, createFixtureTree, removeFixtureTree } from '../test-utils';
import { checkRemoval } from './remove';

const pfs = createFs();

describe('FileSystem', () => {
  describe('#remove', () => {
    let tmpDir = '';

    beforeEach(() => {
      tmpDir = createTmpDir();
    });

    afterEach(() => {
      removeFixtureTree(tmpDir);
    });

    it('removes a directory with nested contents', async () => {
      createFixtureTree({
        [path.join(tmpDir, 'nested', 'entry.txt')]: {
          type: 'file',
          data: 'fixture content'
        }
      });

      await pfs.remove(tmpDir, { recursive: true });
      const exist = fs.existsSync(tmpDir);

      assert(exist === false);
    });

    it('requires explicit recursion to delete a non-empty directory even with force', async () => {
      const files = pfs.at(tmpDir);
      files.sync.write('data/nested/file', 'keep', { parents: true });

      await assert.rejects(files.remove('data'));
      assert.throws(() => files.sync.remove('data', { force: true }));
      assert.strictEqual(files.sync.read('data/nested/file'), 'keep');

      await files.remove('data/nested', { recursive: true });
      files.sync.remove('data');
      files.sync.mkdir('empty');

      await files.remove('empty');

      assert.deepStrictEqual(files.sync.readdir(), []);
    });

    it('ignores only missing paths with force', async () => {
      const files = pfs.at(tmpDir);
      files.sync.write('file', 'keep');

      for (const recursive of [true, false]) {
        const options = { force: true, recursive };

        await files.remove('missing', options);
        files.sync.remove('missing', options);
        const child = 'file/child';
        await assertFileChild(
          () => fs.lstatSync(files.resolve(child)),
          () => files.remove(child, options),
          () => files.sync.remove(child, options),
          undefined
        );
        const signal = AbortSignal.abort(Object.assign(new Error('cancelled'), { code: 'ENOENT' }));

        await assert.rejects(
          files.remove('file', { ...options, signal }),
          { message: 'cancelled' }
        );
        assert.throws(
          () => files.sync.remove('file', { ...options, signal }),
          { message: 'cancelled' }
        );
      }

      assert.strictEqual(files.sync.read('file'), 'keep');
    });

    it('protects the context and its ancestors through aliases', async () => {
      const root = pfs.at(tmpDir);
      const files = root.at('base/project');
      files.sync.write('file', 'keep', { parents: true });
      root.sync.symlink('base', 'alias');
      const options = { recursive: true, force: true };
      const code = 'ERR_FS_PROTECTED_PATH';

      for (const file of ['.', 'child/..', files.pwd, '..', root.resolve('alias/project')]) {
        await assert.rejects(files.remove(file, options), { code, path: files.resolve(file) });
        assert.throws(() => files.sync.remove(file, options), { code, path: files.resolve(file) });
      }
      const alias = root.at('alias/project');

      await assert.rejects(alias.remove(files.pwd, options), { code });
      assert.throws(() => alias.sync.remove(files.pwd, options), { code });
      await assert.rejects(files.emptyDir('..'), { code });
      assert.throws(() => files.sync.emptyDir('..'), { code });
      assert.strictEqual(files.sync.read('file'), 'keep');
    });

    it('protects volume roots even when emptying the context', () => {
      const root = path.parse(tmpDir).root;

      for (const pwd of [root, tmpDir]) {
        for (const empty of [true, false]) {
          assert.throws(() => checkRemoval(pwd, root, empty), { code: 'ERR_FS_PROTECTED_PATH' });
        }
      }
    });

    it('allows emptying pwd and removes a link without following it back to pwd', async () => {
      const files = pfs.at(tmpDir);
      files.sync.write('file', 'keep');
      files.sync.symlink('.', 'link');

      await files.remove('link', { recursive: true });

      assert.strictEqual(files.sync.read('file'), 'keep');

      await files.emptyDir('.');

      assert.deepStrictEqual(files.sync.readdir(), []);

      files.sync.write('dir/file', 'data', { parents: true });

      files.sync.emptyDir('.');

      assert.deepStrictEqual(files.sync.readdir(), []);
    });

    it('rejects for a missing resource', async () => {
      const resourceName = 'fixture-path';

      await assert.rejects(async () => {
        await pfs.remove(path.join(tmpDir, resourceName));
      });
    });

    it('removes a directory with nested contents synchronously', () => {
      createFixtureTree({
        [path.join(tmpDir, 'nested', 'entry.txt')]: {
          type: 'file',
          data: 'fixture content'
        }
      });

      pfs.sync.remove(tmpDir, { recursive: true });

      const exist = fs.existsSync(tmpDir);

      assert(exist === false);
    });

    it('throws for a missing resource synchronously', () => {
      const resourceName = 'fixture-path';

      assert.throws(() => {
        pfs.sync.remove(path.join(tmpDir, resourceName));
      });
    });

    it('removes only the link for a symlink to a directory synchronously', () => {
      const targetPath = path.join(tmpDir, 'target');
      const linkPath = path.join(tmpDir, 'target-link');
      createFixtureTree({
        [targetPath]: { type: 'directory' },
        [linkPath]: {
          type: 'symlink',
          target: targetPath
        }
      });

      pfs.sync.remove(linkPath);

      assert.strictEqual(fs.existsSync(linkPath), false);
      assert(fs.existsSync(targetPath));
    });
  });
});
