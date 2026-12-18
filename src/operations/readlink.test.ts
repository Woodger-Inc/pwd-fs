import { strict as assert } from 'node:assert';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createFs } from '../index';
import { createTmpDir, createFixtureTree, removeFixtureTree } from '../test-utils';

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

    it('reads the stored symlink target', async () => {
      const target = await pfs.readlink(path.join(tmpDir, 'flexapp'));

      assert(target === path.join(tmpDir, 'tings.txt'));
    });

    it('reads the stored symlink target synchronously', () => {
      const target = pfs.sync.readlink(path.join(tmpDir, 'flexapp'));

      assert(target === path.join(tmpDir, 'tings.txt'));
    });
  });
});
