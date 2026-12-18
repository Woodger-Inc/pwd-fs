import { strict as assert } from 'node:assert';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createFs } from '../index';
import { createFixtureTree, createTmpDir, fileSystemCases, removeFixtureTree } from '../test-utils';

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

    for (const { api, files, assertError } of fileSystemCases(pfs)) {
      it(`returns directory entry names (${api})`, async () => {
        createFixtureTree({
          [path.join(tmpDir, 'entry.txt')]: { type: 'file', data: 'fixture content' }
        });

        assert.deepStrictEqual(await files.readdir(tmpDir), ['entry.txt']);
      });

      it(`returns buffer entry names when encoding is null (${api})`, async () => {
        createFixtureTree({
          [path.join(tmpDir, 'entry.txt')]: { type: 'file', data: 'fixture content' }
        });

        const entries = await files.readdir(tmpDir, { encoding: null });

        assert.deepStrictEqual(entries, [Buffer.from('entry.txt')]);
      });

      it(`returns an empty listing for an empty directory (${api})`, async () => {
        assert.deepStrictEqual(await files.readdir(tmpDir), []);
      });

      it(`reports ENOTDIR for a regular file (${api})`, async () => {
        const file = path.join(tmpDir, 'entry.txt');
        createFixtureTree({ [file]: { type: 'file', data: 'fixture content' } });

        await assertError(() => files.readdir(file), { code: 'ENOTDIR' });
      });

      it(`reports ENOENT for a missing directory (${api})`, async () => {
        const missing = path.join(tmpDir, 'missing');

        await assertError(() => files.readdir(missing), { code: 'ENOENT' });
      });
    }
  });
});
