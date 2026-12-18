import { strict as assert } from 'node:assert';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createFs, type AccessMode } from '../index';
import { createTmpDir, createFixtureTree, removeFixtureTree } from '../test-utils';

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
      [path.join(tmpDir, 'digest')]: { type: 'directory' }
    });
  });

  afterEach(() => {
    removeFixtureTree(tmpDir);
  });

  describe('#exists', () => {
    it('returns true for the current working directory', async () => {
      const exist = await pfs.exists('.');

      assert(exist);
    });

    it('returns true for an existing file', async () => {
      const exist = await pfs.exists(path.join(tmpDir, 'tings.txt'));

      assert(exist);
    });

    it('returns true for an existing directory', async () => {
      const exist = await pfs.exists(path.join(tmpDir, 'digest'));

      assert(exist);
    });

    it('returns false for a missing file', async () => {
      const resourceName = 'fixture-path';
      const exist = await pfs.exists(path.join(tmpDir, resourceName));

      assert(exist === false);
      assert.strictEqual(await pfs.at(tmpDir).exists('missing'), false);
    });

    it('returns true for an existing file synchronously', () => {
      const exist = pfs.sync.exists(path.join(tmpDir, 'tings.txt'));

      assert(exist);
    });

    it('returns true for an existing directory synchronously', () => {
      const exist = pfs.sync.exists(path.join(tmpDir, 'digest'));

      assert(exist);
    });

    it('returns false for a missing file synchronously', () => {
      const resourceName = 'fixture-path';

      const exist = pfs.sync.exists(path.join(tmpDir, resourceName));

      assert(exist === false);
    });

    it('propagates invalid path errors', async () => {
      const files = pfs.at(tmpDir);
      const code = 'ERR_INVALID_ARG_VALUE';

      await assert.rejects(files.exists('bad\0path'), { code });
      assert.throws(() => files.sync.exists('bad\0path'), { code });
    });
  });

  describe('#access', () => {
    it('uses the requested access flag synchronously', () => {
      assert.doesNotThrow(() => pfs.sync.access(path.join(tmpDir, 'tings.txt'), 'r'));
    });

    it('rejects an unsupported access mode before checking the path', async () => {
      const mode = 'invalid' as AccessMode;

      await assert.rejects(pfs.access('.', mode), TypeError);
      assert.throws(() => pfs.sync.access('.', mode), TypeError);
    });

    it('reports the missing entry', async () => {
      const files = pfs.at(tmpDir);
      const code = 'ENOENT';

      await assert.rejects(files.access('missing', 'w'), { code, path: files.resolve('missing') });
      assert.throws(() => files.sync.access('missing'), { code });
    });
  });
});
