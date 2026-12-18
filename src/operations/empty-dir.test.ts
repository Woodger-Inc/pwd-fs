import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createFs } from '../index';
import {
  FixtureTree,
  createFixtureTree,
  createTmpDir,
  fileSystemCases,
  removeFixtureTree
} from '../test-utils';

const pfs = createFs();

describe('FileSystem', () => {
  describe('#emptyDir', () => {
    let tmpDir = '';

    beforeEach(() => {
      tmpDir = createTmpDir();

      const frame: FixtureTree = {
        [path.join(tmpDir, 'tings.txt')]: {
          type: 'file',
          data: 'fixture content'
        },
        [path.join(tmpDir, 'digest')]: { type: 'directory' },
        [path.join(tmpDir, 'digest', 'nested.txt')]: {
          type: 'file',
          data: 'fixture content'
        }
      };

      createFixtureTree(frame);
    });

    afterEach(() => {
      removeFixtureTree(tmpDir);
    });

    for (const { api, files, assertError } of fileSystemCases(pfs)) {
      it(`removes all contents and keeps the directory (${api})`, async () => {
        await files.emptyDir(tmpDir);

        assert.deepStrictEqual(fs.readdirSync(tmpDir), []);
      });

      it(`reports ENOTDIR for a file (${api})`, async () => {
        const file = path.join(tmpDir, 'tings.txt');

        await assertError(() => files.emptyDir(file), { code: 'ENOTDIR' });
      });
    }
  });
});
