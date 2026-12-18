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
  let tmpDir = '';

  beforeEach(() => {
    tmpDir = createTmpDir();

    createFixtureTree({
      [path.join(tmpDir, 'tings.txt')]: {
        type: 'file',
        data: 'fixture content'
      },
      [path.join(tmpDir, 'digest')]: { type: 'directory' },
      [path.join(tmpDir, 'flexapp')]: {
        type: 'symlink',
        target: path.join(tmpDir, 'tings.txt')
      }
    });
  });

  afterEach(() => {
    removeFixtureTree(tmpDir);
  });

  it('follows links and treats only ENOENT as a missing target', async () => {
    const files = pfs.at(tmpDir);

    assert.strictEqual((await files.statIfExists('flexapp'))?.isFile(), true);
    assert.strictEqual(files.sync.statIfExists('flexapp')?.isFile(), true);
    assert.strictEqual(await files.isFile('flexapp'), true);
    assert.strictEqual(files.sync.isFile('digest'), false);
    assert.strictEqual(await files.isDirectory('tings.txt'), false);
    assert.strictEqual(files.sync.isDirectory('digest'), true);

    files.sync.remove('tings.txt');

    for (const name of ['tings.txt', 'flexapp']) {
      assert.strictEqual(await files.statIfExists(name), undefined);
      assert.strictEqual(files.sync.statIfExists(name), undefined);
      assert.strictEqual(await files.isFile(name), false);
      assert.strictEqual(files.sync.isFile(name), false);
      assert.strictEqual(await files.isDirectory(name), false);
      assert.strictEqual(files.sync.isDirectory(name), false);
    }
  });

  it('follows native missing-path semantics when a path component is a file', async () => {
    const files = pfs.at(tmpDir);
    const child = 'tings.txt/child';

    for (const method of ['statIfExists', 'isFile', 'isDirectory'] as const) {
      await assertFileChild(
        () => fs.statSync(files.resolve(child)),
        () => files[method](child),
        () => files.sync[method](child),
        method === 'statIfExists' ? undefined : false
      );
    }
  });

  describe('#stat', () => {
    for (const { api, files, assertError } of fileSystemCases(pfs)) {
      it(`returns information for a file (${api})`, async () => {
        const stats = await files.stat(path.join(tmpDir, 'tings.txt'));

        assert(stats.isFile());
      });

      it(`returns information for a directory (${api})`, async () => {
        const stats = await files.stat(path.join(tmpDir, 'digest'));

        assert(stats.isDirectory());
      });

      it(`reports ENOENT for a missing entry (${api})`, async () => {
        const missing = path.join(tmpDir, 'missing');

        await assertError(() => files.stat(missing), { code: 'ENOENT' });
      });
    }
  });

  describe('#lstat', () => {
    for (const { api, files, assertError } of fileSystemCases(pfs)) {
      it(`identifies the link before and after its target is removed (${api})`, async () => {
        const local = files.at(tmpDir);
        const link = path.join(tmpDir, 'flexapp');

        assert((await local.stat('flexapp')).isFile());
        assert((await files.lstat(link)).isSymbolicLink());

        fs.unlinkSync(path.join(tmpDir, 'tings.txt'));

        await assertError(() => local.stat('flexapp'), { code: 'ENOENT' });
        assert((await local.lstat('flexapp')).isSymbolicLink());
      });
    }
  });
});
