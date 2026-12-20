import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createFs } from '../index';
import { createFixtureTree, createTmpDir, fileSystemCases, removeFixtureTree } from '../test-utils';

const pfs = createFs();

describe('FileSystem', () => {
  describe('#symlink', () => {
    let tmpDir = '';

    beforeEach(() => {
      tmpDir = createTmpDir();
    });

    afterEach(() => {
      removeFixtureTree(tmpDir);
    });

    for (const { api, files, assertError } of fileSystemCases(pfs)) {
      for (const entry of [
        { type: 'file', data: 'fixture content' },
        { type: 'directory' }
      ] as const) {
        it(`creates a symbolic link to a ${entry.type} (${api})`, async () => {
          const target = path.join(tmpDir, 'target');
          const link = path.join(tmpDir, 'linkapp');
          createFixtureTree({ [target]: entry });

          await files.symlink(target, link);

          assert(fs.lstatSync(link).isSymbolicLink());
          assert.strictEqual(fs.realpathSync(link), fs.realpathSync(target));
        });
      }

      it(`reports EEXIST and preserves the existing link (${api})`, async () => {
        const requested = path.join(tmpDir, 'requested.txt');
        const existing = path.join(tmpDir, 'existing.txt');
        const link = path.join(tmpDir, 'linkapp');
        createFixtureTree({
          [requested]: { type: 'file', data: 'requested' },
          [existing]: { type: 'file', data: 'existing' },
          [link]: { type: 'symlink', target: existing }
        });

        await assertError(() => files.symlink(requested, link), { code: 'EEXIST' });
        assert.strictEqual(fs.realpathSync(link), fs.realpathSync(existing));
      });
    }
  });
});
