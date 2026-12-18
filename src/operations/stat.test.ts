import { strict as assert } from 'node:assert';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createFs } from '../index';
import { createTmpDir, createFixtureTree, removeFixtureTree } from '../test-utils';

const pfs = createFs();

/**
 * Checks stat() and lstat() for files, directories, and symlinks.
 */
describe('stat', () => {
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

  it('returns information for a file', async () => {
    const stats = await pfs.stat(path.join(tmpDir, 'tings.txt'));

    assert(stats.isFile());
  });

  it('returns information for a directory', async () => {
    const stats = await pfs.stat(path.join(tmpDir, 'digest'));

    assert(stats.isDirectory());
  });

  it('returns information for a symlink', async () => {
    const stats = await pfs.lstat(path.join(tmpDir, 'flexapp'));

    assert(stats.isSymbolicLink());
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

  it('returns information for a symlink synchronously', () => {
    const stats = pfs.sync.lstat(path.join(tmpDir, 'flexapp'));

    assert(stats.isSymbolicLink());
  });

  it('throws for a missing resource synchronously', () => {
    const resourceName = 'fixture-path';

    assert.throws(() => {
      pfs.sync.stat(path.join(tmpDir, resourceName));
    });
  });
});

describe('stat and lstat', () => {
  it('reports the target with stat and the link itself with lstat', async (t) => {
    const files = createFs(createTmpDir());
    t.after(() => removeFixtureTree(files.pwd));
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
