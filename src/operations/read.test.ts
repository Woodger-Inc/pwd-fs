import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createFs } from '../index';
import {
  assertFileChild,
  createFixtureTree,
  createTmpDir,
  fileSystemCases,
  removeFixtureTree
} from '../test-utils';

const pfs = createFs();

describe('FileSystem', () => {
  let tingsContent = '';
  let tmpDir = '';

  beforeEach(() => {
    tmpDir = createTmpDir();
    tingsContent = 'fixture payload';

    createFixtureTree({
      [path.join(tmpDir, 'tings.txt')]: {
        type: 'file',
        data: tingsContent
      }
    });
  });

  afterEach(() => {
    removeFixtureTree(tmpDir);
  });

  describe('#readIfExists', () => {
    it('distinguishes missing files from empty text and other read errors', async () => {
      const files = pfs.at(tmpDir);
      files.sync.write('empty', '');

      assert.strictEqual(await files.readIfExists('missing'), undefined);
      assert.strictEqual(files.sync.readIfExists('missing'), undefined);
      assert.strictEqual(await files.readIfExists('empty'), '');
      assert.strictEqual(files.sync.readIfExists('empty'), '');

      const bytes = Buffer.from(tingsContent).toString('hex');

      assert.strictEqual(await files.readIfExists('tings.txt', 'hex'), bytes);
      assert.strictEqual(files.sync.readIfExists('tings.txt', { encoding: 'hex' }), bytes);

      const child = 'tings.txt/child';
      await assertFileChild(
        () => fs.readFileSync(files.resolve(child), 'utf8'),
        () => files.readIfExists(child),
        () => files.sync.readIfExists(child),
        undefined
      );
    });
  });

  describe('#read', () => {
    for (const { api, files, assertError } of fileSystemCases(pfs)) {
      it(`reads file content as a string by default (${api})`, async () => {
        const content = await files.read(path.join(tmpDir, 'tings.txt'));

        assert.strictEqual(content, tingsContent);
      });

      it(`reports ENOENT for a missing file (${api})`, async () => {
        const missing = path.join(tmpDir, 'missing');

        await assertError(() => files.read(missing), { code: 'ENOENT' });
      });
    }

    it('reports EISDIR for a directory', async () => {
      await assert.rejects(pfs.read(tmpDir), { code: 'EISDIR' });
    });
  });

  describe('#readBuffer', () => {
    for (const { api, files } of fileSystemCases(pfs)) {
      it(`returns the original bytes of text and binary files (${api})`, async () => {
        const local = files.at(tmpDir);
        const payload = Buffer.from([0, 255, 1]);
        pfs.sync.write(local.resolve('binary'), payload);

        const text = await files.readBuffer(path.join(tmpDir, 'tings.txt'));

        assert.deepStrictEqual(text, Buffer.from(tingsContent));
        assert.strictEqual(await local.read('binary', 'hex'), '00ff01');
        assert.strictEqual(await local.read('binary', { encoding: 'hex' }), '00ff01');
        assert.deepStrictEqual(await local.readBuffer('binary'), payload);
      });
    }
  });
});
