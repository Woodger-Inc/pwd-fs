import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createFs } from '../index';
import { createFixtureTree, createTmpDir, fileSystemCases, removeFixtureTree } from '../test-utils';

const pfs = createFs();

describe('FileSystem', () => {
  describe('#write', () => {
    let tmpDir = '';

    beforeEach(() => {
      tmpDir = createTmpDir();

      createFixtureTree({
        [path.join(tmpDir, 'tings.txt')]: {
          type: 'file',
          data: 'hoodie'
        }
      });
    });

    afterEach(() => {
      removeFixtureTree(tmpDir);
    });

    for (const { api, files } of fileSystemCases(pfs)) {
      it(`appends content to a file (${api})`, async () => {
        const payload = 'fixture payload';
        const filePath = path.join(tmpDir, 'tings.txt');

        await files.write(filePath, payload, { flag: 'a' });

        assert.strictEqual(fs.readFileSync(filePath, 'utf8'), `hoodie${payload}`);
      });
    }
  });
});
