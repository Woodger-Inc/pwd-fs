import { strict as assert } from 'node:assert';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createFs } from '../index';
import { createFixtureTree, createTmpDir, fileSystemCases, removeFixtureTree } from '../test-utils';

const pfs = createFs();

describe('FileSystem', () => {
  describe('#readlink', () => {
    let tmpDir = '';

    beforeEach(() => {
      tmpDir = createTmpDir();

      createFixtureTree({
        [path.join(tmpDir, 'tings.txt')]: {
          type: 'file',
          data: 'fixture content'
        },
        [path.join(tmpDir, 'flexapp')]: {
          type: 'symlink',
          target: path.join(tmpDir, 'tings.txt')
        }
      });
    });

    afterEach(() => {
      removeFixtureTree(tmpDir);
    });

    for (const { api, files } of fileSystemCases(pfs)) {
      it(`reads the stored symlink target (${api})`, async () => {
        const target = await files.readlink(path.join(tmpDir, 'flexapp'));

        assert.strictEqual(target, path.join(tmpDir, 'tings.txt'));
      });
    }
  });
});
