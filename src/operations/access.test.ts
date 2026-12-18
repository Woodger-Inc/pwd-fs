import { strict as assert } from 'node:assert';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createFs, type AccessMode } from '../index';
import { createTmpDir, createFixtureTree, removeFixtureTree } from '../test-utils';

const pfs = createFs();

/**
 * Verifies existence and access checks exposed by exists() and access().
 */
describe('exists and access', () => {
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

  it(`returns true for the current working directory`, async () => {
    const exist = await pfs.exists('.');

    assert(exist);
  });

  it(`returns true for an existing file`, async () => {
    const exist = await pfs.exists(path.join(tmpDir, 'tings.txt'));

    assert(exist);
  });

  it(`returns true for an existing directory`, async () => {
    const exist = await pfs.exists(path.join(tmpDir, 'digest'));

    assert(exist);
  });

  it(`returns false for a missing file`, async () => {
    const resourceName = 'fixture-path';
    const exist = await pfs.exists(path.join(tmpDir, resourceName));

    assert(exist === false);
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

  it('uses the requested access flag synchronously', () => {
    assert.doesNotThrow(() => pfs.sync.access(path.join(tmpDir, 'tings.txt'), 'r'));
  });
});

describe('access failures', () => {
  it('rejects an unsupported access mode before checking the path', async () => {
    const mode = 'invalid' as AccessMode;

    await assert.rejects(pfs.access('.', mode), TypeError);
    assert.throws(() => pfs.sync.access('.', mode), TypeError);
  });

  it('only returns false for missing entries', async (t) => {
    const files = createFs(createTmpDir());
    t.after(() => removeFixtureTree(files.pwd));

    assert.strictEqual(await files.exists('missing'), false);
    await assert.rejects(files.access('missing', 'w'), { code: 'ENOENT', path: files.resolve('missing') });
    assert.throws(() => files.sync.access('missing'), { code: 'ENOENT' });
    await assert.rejects(files.exists('bad\0path'), { code: 'ERR_INVALID_ARG_VALUE' });
    assert.throws(() => files.sync.exists('bad\0path'), { code: 'ERR_INVALID_ARG_VALUE' });
  });
});
