import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createFs, type PermissionOptions } from '../index';
import { createTmpDir, createFixtureTree, removeFixtureTree } from '../test-utils';

const pfs = createFs();

/**
 * Ensures recursive permission updates affect both directories and nested files.
 */
const itUnix = process.platform === 'win32' ? it.skip : it;

describe('chmod', () => {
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

  it('rejects preserving links when changing permissions', async () => {
    const options = { symlinks: 'preserve' } as unknown as PermissionOptions;
    const file = path.join(tmpDir, 'tings.txt');

    await assert.rejects(pfs.chmod(file, 0o600, options), TypeError);
    assert.throws(() => pfs.sync.chmod(file, 0o600, options), TypeError);
  });

  itUnix('updates directory and nested file modes recursively', async () => {
    await pfs.chmod(tmpDir, 0o555, { recursive: true });

    const dirMode = fs.statSync(tmpDir).mode & 0o777;
    const fileMode = fs.statSync(path.join(tmpDir, 'tings.txt')).mode & 0o777;

    assert.strictEqual(dirMode, 0o555);
    assert.strictEqual(fileMode, 0o555);
  });

  it('rejects an invalid mode during recursive traversal', async () => {
    await assert.rejects(pfs.chmod(tmpDir, -2, { recursive: true }), { code: 'ERR_OUT_OF_RANGE' });
  });

  it('rejects for a missing resource', async () => {
    const missingPath = path.join(tmpDir, 'missing');

    await assert.rejects(async () => {
      await pfs.chmod(missingPath, 0o744);
    });
  });

  itUnix('updates directory and nested file modes recursively synchronously', () => {
    pfs.sync.chmod(tmpDir, 0o555, { recursive: true });

    const dirMode = fs.statSync(tmpDir).mode & 0o777;
    const fileMode = fs.statSync(path.join(tmpDir, 'tings.txt')).mode & 0o777;

    assert.strictEqual(dirMode, 0o555);
    assert.strictEqual(fileMode, 0o555);
  });

  itUnix('updates file mode synchronously', () => {
    pfs.sync.chmod(path.join(tmpDir, 'tings.txt'), 0o444);

    const fileMode = fs.statSync(path.join(tmpDir, 'tings.txt')).mode & 0o777;

    assert.strictEqual(fileMode, 0o444);
  });

  it('throws for a missing resource synchronously', () => {
    const missingPath = path.join(tmpDir, 'missing');

    assert.throws(() => {
      pfs.sync.chmod(missingPath, 0o744);
    });
  });
});

describe('permission traversal', () => {
  itUnix('changes only the named entry unless recursion is requested', async (t) => {
    const files = createFs(createTmpDir());
    t.after(() => removeFixtureTree(files.pwd));
    files.sync.mkdir('src');
    files.sync.write('src/file', 'data', { mode: 0o600 });

    await files.chmod('src', 0o755);
    assert.strictEqual(files.sync.stat('src/file').mode & 0o777, 0o600);
    files.sync.chmod('src', 0o700);
    assert.strictEqual(files.sync.stat('src/file').mode & 0o777, 0o600);
  });

  itUnix('skips links by default in recursive mode and follows them on request', async (t) => {
    const files = createFs(createTmpDir());
    t.after(() => removeFixtureTree(files.pwd));
    files.sync.mkdir('src');
    files.sync.write('outside', 'data', { mode: 0o600 });
    files.sync.symlink('outside', 'src/link');

    await files.chmod('src', 0o755, { recursive: true });
    assert.strictEqual(files.sync.stat('outside').mode & 0o777, 0o600);
    files.sync.chmod('src', 0o700, { recursive: true, symlinks: 'follow' });
    assert.strictEqual(files.sync.stat('outside').mode & 0o777, 0o700);
  });
});
