import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createFs } from '../index';
import { createFixtureTree, createTmpDir, fileSystemCases, removeFixtureTree } from '../test-utils';

const pfs = createFs();

describe('FileSystem', () => {
  describe('#rename', () => {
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
      it(`renames a file (${api})`, async () => {
        const source = path.join(tmpDir, 'tings.txt');
        const destination = path.join(tmpDir, 'newapp.txt');

        await files.rename(source, destination);

        assert.strictEqual(fs.readFileSync(destination, 'utf8'), 'fixture content');
        assert.strictEqual(fs.existsSync(source), false);
      });

      it(`renames a directory (${api})`, async () => {
        const source = path.join(tmpDir, 'digest');
        const destination = path.join(tmpDir, 'newxbase');

        await files.rename(source, destination);

        assert(fs.statSync(destination).isDirectory());
        assert.strictEqual(fs.existsSync(source), false);
      });

      it(`reports ENOENT for a missing source (${api})`, async () => {
        const source = path.join(tmpDir, 'missing');
        const destination = path.join(tmpDir, 'newxbase');

        await assertError(() => files.rename(source, destination), { code: 'ENOENT' });
      });
    }
  });
});
