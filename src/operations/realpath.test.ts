import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createFs } from '../index';
import { createTmpDir, createFixtureTree, removeFixtureTree } from '../test-utils';

const pfs = createFs();

describe('FileSystem', () => {
  describe('#realpath', () => {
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

    it('resolves the canonical target path', async () => {
      const target = await pfs.realpath(path.join(tmpDir, 'flexapp'));

      // On Windows, realpathSync can keep a short name that the native async call expands.
      assert.strictEqual(target, await fs.promises.realpath(path.join(tmpDir, 'tings.txt')));
    });

    it('resolves the canonical target path synchronously', () => {
      const target = pfs.sync.realpath(path.join(tmpDir, 'flexapp'));

      assert.strictEqual(target, fs.realpathSync(path.join(tmpDir, 'tings.txt')));
    });
  });
});
