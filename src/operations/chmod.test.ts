import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createFs, type PermissionOptions } from '../index';
import { createFixtureTree, createTmpDir, fileSystemCases, removeFixtureTree } from '../test-utils';

const pfs = createFs();

const itUnix = process.platform === 'win32' ? it.skip : it;

describe('FileSystem', () => {
  describe('#chmod', () => {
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

    for (const { api, files, assertError } of fileSystemCases(pfs)) {
      itUnix(`updates directory and nested file modes recursively (${api})`, async () => {
        await files.chmod(tmpDir, 0o555, { recursive: true });

        assert.strictEqual(fs.statSync(tmpDir).mode & 0o777, 0o555);
        assert.strictEqual(fs.statSync(path.join(tmpDir, 'tings.txt')).mode & 0o777, 0o555);
      });

      it(`reports ENOENT for a missing entry (${api})`, async () => {
        const missing = path.join(tmpDir, 'missing');

        await assertError(() => files.chmod(missing, 0o744), { code: 'ENOENT' });
      });
    }

    it('rejects an invalid mode during recursive traversal', async () => {
      await assert.rejects(
        pfs.chmod(tmpDir, -2, { recursive: true }),
        { code: 'ERR_OUT_OF_RANGE' }
      );
    });

    itUnix('updates file mode synchronously', () => {
      pfs.sync.chmod(path.join(tmpDir, 'tings.txt'), 0o444);

      const fileMode = fs.statSync(path.join(tmpDir, 'tings.txt')).mode & 0o777;

      assert.strictEqual(fileMode, 0o444);
    });

    itUnix('changes only the named entry unless recursion is requested', async () => {
      const files = pfs.at(tmpDir);
      files.sync.mkdir('src');
      files.sync.write('src/file', 'data', { mode: 0o600 });

      await files.chmod('src', 0o755);

      assert.strictEqual(files.sync.stat('src/file').mode & 0o777, 0o600);

      files.sync.chmod('src', 0o700);

      assert.strictEqual(files.sync.stat('src/file').mode & 0o777, 0o600);
    });

    itUnix('skips links by default in recursive mode and follows them on request', async () => {
      const files = pfs.at(tmpDir);
      files.sync.mkdir('src');
      files.sync.write('outside', 'data', { mode: 0o600 });
      files.sync.symlink('outside', 'src/link');

      await files.chmod('src', 0o755, { recursive: true });

      assert.strictEqual(files.sync.stat('outside').mode & 0o777, 0o600);

      files.sync.chmod('src', 0o700, { recursive: true, symlinks: 'follow' });

      assert.strictEqual(files.sync.stat('outside').mode & 0o777, 0o700);
    });
  });
});
