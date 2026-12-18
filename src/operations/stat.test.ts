import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createFs } from '../index';
import { assertFileChild, createTmpDir, createFixtureTree, removeFixtureTree } from '../test-utils';

const pfs = createFs();

describe('FileSystem', () => {
  let tmpDir = '';

  beforeEach(() => {
    tmpDir = createTmpDir();

    createFixtureTree({
      [path.join(tmpDir, 'tings.txt')]: {
        type: 'file',
        data: 'fixture content'
      },
      [path.join(tmpDir, 'digest')]: { type: 'directory' },
      [path.join(tmpDir, 'flexapp')]: {
        type: 'symlink',
        target: path.join(tmpDir, 'tings.txt')
      }
    });
  });

  afterEach(() => {
    removeFixtureTree(tmpDir);
  });

  it('follows links and treats only ENOENT as a missing target', async () => {
    const files = pfs.at(tmpDir);

    assert.strictEqual((await files.statIfExists('flexapp'))?.isFile(), true);
    assert.strictEqual(files.sync.statIfExists('flexapp')?.isFile(), true);
    assert.strictEqual(await files.isFile('flexapp'), true);
    assert.strictEqual(files.sync.isFile('digest'), false);
    assert.strictEqual(await files.isDirectory('tings.txt'), false);
    assert.strictEqual(files.sync.isDirectory('digest'), true);

    files.sync.remove('tings.txt');

    for (const name of ['tings.txt', 'flexapp']) {
      assert.strictEqual(await files.statIfExists(name), undefined);
      assert.strictEqual(files.sync.statIfExists(name), undefined);
      assert.strictEqual(await files.isFile(name), false);
      assert.strictEqual(files.sync.isFile(name), false);
      assert.strictEqual(await files.isDirectory(name), false);
      assert.strictEqual(files.sync.isDirectory(name), false);
    }
  });

  it('follows native missing-path semantics when a path component is a file', async () => {
    const files = pfs.at(tmpDir);
    const child = 'tings.txt/child';

    for (const method of ['statIfExists', 'isFile', 'isDirectory'] as const) {
      await assertFileChild(
        () => fs.statSync(files.resolve(child)),
        () => files[method](child),
        () => files.sync[method](child),
        method === 'statIfExists' ? undefined : false
      );
    }
  });

  describe('#stat', () => {
    it('returns information for a file', async () => {
      const stats = await pfs.stat(path.join(tmpDir, 'tings.txt'));

      assert(stats.isFile());
    });

    it('returns information for a directory', async () => {
      const stats = await pfs.stat(path.join(tmpDir, 'digest'));

      assert(stats.isDirectory());
    });

    it('rejects for a missing resource', async () => {
      const resourceName = 'fixture-path';

      await assert.rejects(async () => {
        await pfs.stat(path.join(tmpDir, resourceName));
      });
    });

    it('returns information for a file synchronously', () => {
      const stats = pfs.sync.stat(path.join(tmpDir, 'tings.txt'));

      assert(stats.isFile());
    });

    it('returns information for a directory synchronously', () => {
      const stats = pfs.sync.stat(path.join(tmpDir, 'digest'));

      assert(stats.isDirectory());
    });

    it('throws for a missing resource synchronously', () => {
      const resourceName = 'fixture-path';

      assert.throws(() => {
        pfs.sync.stat(path.join(tmpDir, resourceName));
      });
    });
  });

  describe('#lstat', () => {
    it('returns information for a symlink', async () => {
      const stats = await pfs.lstat(path.join(tmpDir, 'flexapp'));

      assert(stats.isSymbolicLink());
    });

    it('returns information for a symlink synchronously', () => {
      const stats = pfs.sync.lstat(path.join(tmpDir, 'flexapp'));

      assert(stats.isSymbolicLink());
    });

    it('reports the target with stat and the link itself with lstat', async () => {
      const files = pfs.at(tmpDir);
      files.sync.write('target', 'hello');
      await files.symlink('target', 'link');

      assert((await files.stat('link')).isFile());
      assert(files.sync.stat('link').isFile());
      assert((await files.lstat('link')).isSymbolicLink());
      assert(files.sync.lstat('link').isSymbolicLink());

      await files.remove('target');

      await assert.rejects(files.stat('link'), { code: 'ENOENT' });
      assert((await files.lstat('link')).isSymbolicLink());
    });
  });
});
