import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createFs } from '../index';
import { createTmpDir, createFixtureTree, removeFixtureTree } from '../test-utils';

const pfs = createFs();

describe('FileSystem', () => {
  describe('#chown', () => {
    let tmpDir = '';

    beforeEach(() => {
      tmpDir = createTmpDir();

      createFixtureTree({
        [path.join(tmpDir, 'tings.txt')]: {
          type: 'file',
          data: 'fixture content'
        },
        [path.join(tmpDir, 'digest')]: { type: 'directory' }
      });
    });

    afterEach(() => {
      removeFixtureTree(tmpDir);
    });

    it('preserves file owner and group when options are omitted', async () => {
      const filePath = path.join(tmpDir, 'tings.txt');
      const before = fs.statSync(filePath);

      await pfs.chown(filePath);

      const after = fs.statSync(filePath);
      assert.strictEqual(after.uid, before.uid);
      assert.strictEqual(after.gid, before.gid);
    });

    it('preserves directory owner and group when options are omitted', async () => {
      const dirPath = path.join(tmpDir, 'digest');
      const before = fs.statSync(dirPath);

      await pfs.chown(dirPath);

      const after = fs.statSync(dirPath);
      assert.strictEqual(after.uid, before.uid);
      assert.strictEqual(after.gid, before.gid);
    });

    it('rejects an invalid uid on Unix', { skip: process.platform === 'win32' }, async () => {
      await assert.rejects(pfs.chown(path.join(tmpDir, 'tings.txt'), { uid: 1.5 }), {
        code: 'ERR_OUT_OF_RANGE'
      });
    });

    for (const sync of [false, true]) {
      it(`preserves a child's own group when only uid is provided (sync ${String(sync)})`, async (t) => {
        const { uid, gid } = fs.statSync(tmpDir);
        const childGid = process.getgroups?.().find((group) => group !== gid);
        if (childGid === undefined) {
          return t.skip('Requires membership in a second group');
        }

        const file = path.join(tmpDir, 'tings.txt');
        fs.chownSync(file, uid, childGid);

        if (sync) {
          pfs.sync.chown(tmpDir, { uid, recursive: true });
        }
        else {
          await pfs.chown(tmpDir, { uid, recursive: true });
        }

        assert.strictEqual(fs.statSync(file).gid, childGid);
      });
    }

    it('rejects for a missing resource', async () => {
      const resourceName = 'fixture-path';

      await assert.rejects(async () => {
        await pfs.chown(path.join(tmpDir, resourceName));
      });
    });

    it('preserves file owner and group when uid and gid are omitted synchronously', () => {
      const filePath = path.join(tmpDir, 'tings.txt');
      const before = fs.statSync(filePath);

      pfs.sync.chown(filePath);

      const after = fs.statSync(filePath);
      assert.strictEqual(after.uid, before.uid);
      assert.strictEqual(after.gid, before.gid);
    });

    it('preserves directory owner and group when uid and gid are omitted synchronously', () => {
      const dirPath = path.join(tmpDir, 'digest');
      const before = fs.statSync(dirPath);

      pfs.sync.chown(dirPath);

      const after = fs.statSync(dirPath);
      assert.strictEqual(after.uid, before.uid);
      assert.strictEqual(after.gid, before.gid);
    });

    it('throws for a missing resource synchronously', () => {
      const resourceName = 'fixture-path';

      assert.throws(() => {
        pfs.sync.chown(path.join(tmpDir, resourceName));
      });
    });
  });
});
