import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createFs } from '../index';
import { createTmpDir, createFixtureTree, removeFixtureTree } from '../test-utils';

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

    it('appends content to a file', async () => {
      const payload = 'fixture payload';

      const filePath = path.join(tmpDir, 'tings.txt');
      await pfs.write(filePath, payload, { flag: 'a' });
      const content = fs.readFileSync(filePath, 'utf8');

      assert.strictEqual(content, `hoodie${payload}`);
    });

    it('appends content to a file synchronously', () => {
      const payload = 'fixture payload';

      const filePath = path.join(tmpDir, 'tings.txt');
      pfs.sync.write(filePath, payload, { flag: 'a' });

      const content = fs.readFileSync(filePath, 'utf8');

      assert.strictEqual(content, `hoodie${payload}`);
    });
  });
});
