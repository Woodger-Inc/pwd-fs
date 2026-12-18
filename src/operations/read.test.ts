import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createFs } from '../index';
import { assertFileChild, createTmpDir, createFixtureTree, removeFixtureTree } from '../test-utils';

const pfs = createFs();

/**
 * Covers text and binary reads together with failure cases.
 */
describe('read', () => {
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

  it('reads file content as a string by default', async () => {
    const content = await pfs.read(path.join(tmpDir, 'tings.txt'));

    assert.strictEqual(content, tingsContent);
  });

  it('reads file content as a buffer with readBuffer', async () => {
    const buffer = await pfs.readBuffer(path.join(tmpDir, 'tings.txt'));

    assert(buffer instanceof Buffer);
    assert.strictEqual(buffer.toString('utf8'), tingsContent);
  });

  it('rejects when resource is not a file', async () => {
    await assert.rejects(async () => {
      await pfs.read(tmpDir);
    });
  });

  it('rejects for a missing resource', async () => {
    const resourceName = 'fixture-path';

    await assert.rejects(async () => {
      await pfs.read(path.join(tmpDir, resourceName));
    });
  });

  it('reads file content as a string by default synchronously', () => {
    const content = pfs.sync.read(path.join(tmpDir, 'tings.txt'));

    assert.strictEqual(content, tingsContent);
  });

  it('reads file content as a buffer with readBuffer synchronously', () => {
    const buf = pfs.sync.readBuffer(path.join(tmpDir, 'tings.txt'));

    assert(buf instanceof Buffer);
    assert.strictEqual(buf.toString('utf8'), tingsContent);
  });

  it('throws for a missing resource synchronously', () => {
    const resourceName = 'fixture-path';

    assert.throws(() => {
      pfs.sync.read(path.join(tmpDir, resourceName));
    });
  });
});
