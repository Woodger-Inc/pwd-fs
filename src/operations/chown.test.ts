import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createFs } from '../index';
import { createFixtureTree, createTmpDir, fileSystemCases, removeFixtureTree } from '../test-utils';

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

    for (const { api, files, assertError } of fileSystemCases(pfs)) {
      for (const [kind, name] of [['file', 'tings.txt'], ['directory', 'digest']] as const) {
        it(`preserves ${kind} owner and group when options are omitted (${api})`, async () => {
          const file = path.join(tmpDir, name);
          const before = fs.statSync(file);

          await files.chown(file);

          const after = fs.statSync(file);

          assert.strictEqual(after.uid, before.uid);
          assert.strictEqual(after.gid, before.gid);
        });
      }

      it(`reports ENOENT for a missing entry (${api})`, async () => {
        const missing = path.join(tmpDir, 'missing');

        await assertError(() => files.chown(missing), { code: 'ENOENT' });
      });

      it(`preserves the child group for a uid-only change (${api})`, async (t) => {
        const { uid, gid } = fs.statSync(tmpDir);
        const childGid = process.getgroups?.().find((group) => group !== gid);
        if (childGid === undefined) {
          return t.skip('Requires membership in a second group');
        }

        const file = path.join(tmpDir, 'tings.txt');
        fs.chownSync(file, uid, childGid);

        await files.chown(tmpDir, { uid, recursive: true });

        assert.strictEqual(fs.statSync(file).gid, childGid);
      });
    }

    it('rejects an invalid uid on Unix', { skip: process.platform === 'win32' }, async () => {
      await assert.rejects(pfs.chown(path.join(tmpDir, 'tings.txt'), { uid: 1.5 }), {
        code: 'ERR_OUT_OF_RANGE'
      });
    });
  });
});
