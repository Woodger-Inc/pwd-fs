import { strict as assert } from 'node:assert';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createFs } from '../index';
import { createTmpDir, createFixtureTree, removeFixtureTree } from '../test-utils';

const pfs = createFs();

describe('FileSystem', () => {
  describe('#readdir', () => {
    let tmpDir = '';

    beforeEach(() => {
      tmpDir = createTmpDir();
    });

    afterEach(() => {
      removeFixtureTree(tmpDir);
    });

    it('returns directory entry names', async () => {
      createFixtureTree({
        [path.join(tmpDir, 'entry.txt')]: {
          type: 'file',
          data: 'fixture content'
        }
      });

      const entries = await pfs.readdir(tmpDir);

      assert.deepStrictEqual(entries, ['entry.txt']);
    });

    it('returns buffer entry names when encoding is null', async () => {
      createFixtureTree({
        [path.join(tmpDir, 'entry.txt')]: {
          type: 'file',
          data: 'fixture content'
        }
      });

      const entries = await pfs.readdir(tmpDir, {
        encoding: null
      });

      assert.deepStrictEqual(entries, [Buffer.from('entry.txt')]);
    });

    it('returns an empty listing for an empty directory', async () => {
      const entries = await pfs.readdir(tmpDir);

      assert.deepStrictEqual(entries, []);
    });

    it('rejects when resource is not a directory', async () => {
      const filePath = path.join(tmpDir, 'entry.txt');
      createFixtureTree({
        [filePath]: {
          type: 'file',
          data: 'fixture content'
        }
      });

      await assert.rejects(async () => {
        await pfs.readdir(filePath);
      });
    });

    it('rejects for a missing resource', async () => {
      const resourceName = 'fixture-path';

      await assert.rejects(async () => {
        await pfs.readdir(path.join(tmpDir, resourceName));
      });
    });

    it('returns directory entry names synchronously', () => {
      createFixtureTree({
        [path.join(tmpDir, 'entry.txt')]: {
          type: 'file',
          data: 'fixture content'
        }
      });

      const entries = pfs.sync.readdir(tmpDir);

      assert.deepStrictEqual(entries, ['entry.txt']);
    });

    it('returns buffer entry names when encoding is null synchronously', () => {
      createFixtureTree({
        [path.join(tmpDir, 'entry.txt')]: {
          type: 'file',
          data: 'fixture content'
        }
      });

      const entries = pfs.sync.readdir(tmpDir, { encoding: null });

      assert.deepStrictEqual(entries, [Buffer.from('entry.txt')]);
    });

    it('returns an empty listing for an empty directory synchronously', () => {
      const entries = pfs.sync.readdir(tmpDir);

      assert.deepStrictEqual(entries, []);
    });

    it('throws when resource is not a directory synchronously', () => {
      const filePath = path.join(tmpDir, 'entry.txt');
      createFixtureTree({
        [filePath]: {
          type: 'file',
          data: 'fixture content'
        }
      });

      assert.throws(() => {
        pfs.sync.readdir(filePath);
      });
    });

    it('throws for a missing resource synchronously', () => {
      const resourceName = 'fixture-path';

      assert.throws(() => {
        pfs.sync.readdir(path.join(tmpDir, resourceName));
      });
    });
  });
});
