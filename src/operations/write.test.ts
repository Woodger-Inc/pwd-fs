import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createFs } from '../index';
import { createTmpDir, createFixtureTree, removeFixtureTree } from '../test-utils';

const pfs = createFs();

/**
 * Covers file writes, overwrite behavior, and explicit mode handling.
 */
const itUnix = process.platform === 'win32' ? it.skip : it;

describe('write', () => {
  let tmpDir = '';

  beforeEach(() => {
    tmpDir = createTmpDir();

    createFixtureTree({
      [path.join(tmpDir, 'tings.txt')]: {
        type: 'file',
        data: 'fixture content'
      }
    });
  });

  afterEach(() => {
    removeFixtureTree(tmpDir);
  });

  it('writes content to a new file', async () => {
    const payload = 'fixture payload';
    const resourceName = 'fixture-path';
    const filePath = path.join(tmpDir, `${resourceName}.txt`);

    await pfs.write(filePath, payload);
    const content = fs.readFileSync(filePath, 'utf8');

    assert.strictEqual(content, payload);
  });

  it('replaces content when the file already exists', async () => {
    const payload = 'fixture payload';

    await pfs.write(path.join(tmpDir, 'tings.txt'), payload);
    const content = fs.readFileSync(path.join(tmpDir, 'tings.txt'), 'utf8');

    assert.strictEqual(content, payload);
  });

  it('rejects when the target is a directory', async () => {
    const payload = 'fixture payload';

    await assert.rejects(async () => {
      await pfs.write(tmpDir, payload);
    });
  });

  it(`rejects an unsupported 'flag' option`, async () => {
    const payload = 'fixture payload';

    await assert.rejects(async () => {
      await pfs.write(path.join(tmpDir, 'tings.txt'), payload, {
        flag: 'r'
      });
    });
  });

  it('writes content to a new file synchronously', () => {
    const payload = 'fixture payload';
    const resourceName = 'fixture-path';
    const filePath = path.join(tmpDir, `${resourceName}.txt`);

    pfs.sync.write(filePath, payload);

    const content = fs.readFileSync(filePath, 'utf8');

    assert.strictEqual(content, payload);
  });

  it('throws when the target is a directory synchronously', () => {
    const payload = 'fixture payload';

    assert.throws(() => {
      pfs.sync.write(tmpDir, payload);
    });
  });

  it(`throws for an unsupported 'flag' option synchronously`, () => {
    const payload = 'fixture payload';

    assert.throws(() => {
      pfs.sync.write(path.join(tmpDir, 'tings.txt'), payload, { flag: 'r' });
    });
  });

  itUnix('applies mode to the created file synchronously', () => {
    const resourceName = 'fixture-path';
    const filePath = path.join(tmpDir, `${resourceName}.txt`);

    pfs.sync.write(filePath, 'x', { mode: 0o644 });

    const mode = fs.statSync(filePath).mode & 0o777;

    const reference = path.join(tmpDir, 'reference');
    fs.writeFileSync(reference, 'x', { mode: 0o644 });
    assert.strictEqual(mode, fs.statSync(reference).mode & 0o777);
  });
});

describe('write permissions', () => {
  itUnix('preserves the existing mode even when a creation mode is supplied', async (t) => {
    const files = createFs(createTmpDir());
    t.after(() => removeFixtureTree(files.pwd));

    await files.write('private', 'old', { mode: 0o600 });
    await files.write('private', 'new', { mode: 0o666 });
    assert.strictEqual(files.sync.stat('private').mode & 0o777, 0o600);
    files.sync.write('private', '!', { flag: 'a' });
    assert.strictEqual((await files.stat('private')).mode & 0o777, 0o600);
  });
});

describe('atomic writes', () => {
  it('replaces the named entry without modifying another hard link', async (t) => {
    const files = createFs(createTmpDir());
    t.after(() => removeFixtureTree(files.pwd));

    await files.write('file', 'old', { atomic: true, mode: 0o600 });
    fs.linkSync(files.resolve('file'), files.resolve('original'));
    await files.write('file', 'new', { atomic: true });
    assert.strictEqual(await files.read('file'), 'new');
    assert.strictEqual(files.sync.read('original'), 'old');
    files.sync.write('file', Buffer.from('sync'), { atomic: true });
    assert.strictEqual(files.sync.read('file'), 'sync');
    assert.strictEqual(files.sync.readdir().length, 2);
  });

  itUnix('keeps the original permission bits on replacement', async (t) => {
    const files = createFs(createTmpDir());
    t.after(() => removeFixtureTree(files.pwd));
    files.sync.write('private', 'one', { mode: 0o600 });
    await files.write('private', 'two', { mode: 0o666, atomic: true });
    assert.strictEqual(files.sync.stat('private').mode & 0o777, 0o600);
    files.sync.write('private', 'three', { atomic: true });
    assert.strictEqual(files.sync.stat('private').mode & 0o777, 0o600);
  });

  it('cleans up its temporary file after write failure', async (t) => {
    const files = createFs(createTmpDir());
    t.after(() => removeFixtureTree(files.pwd));
    files.sync.write('file', 'original');
    const invalid = 123 as unknown as string;
    await assert.rejects(files.write('file', invalid, { atomic: true }), TypeError);
    assert.throws(() => files.sync.write('file', invalid, { atomic: true }), TypeError);
    assert.deepStrictEqual(files.sync.readdir(), ['file']);
    assert.strictEqual(files.sync.read('file'), 'original');
  });

  it('rejects append flags, symlinks and cancelled writes without changing the file', async (t) => {
    const files = createFs(createTmpDir());
    t.after(() => removeFixtureTree(files.pwd));
    files.sync.write('original', 'hello');
    files.sync.symlink('original', 'alias');
    const code = 'ERR_FS_ATOMIC_TARGET';
    await assert.rejects(files.write('alias', 'oops', { atomic: true }), { code });
    assert.throws(() => files.sync.write('alias', 'oops', { atomic: true }), { code });
    await assert.rejects(files.write('original', 'oops', { atomic: true, flag: 'a' }), TypeError);
    assert.throws(() => files.sync.write('original', 'oops', { atomic: true, flag: 'wx' }), TypeError);
    const signal = AbortSignal.abort();
    await assert.rejects(files.write('original', 'oops', { atomic: true, signal }), { name: 'AbortError' });
    assert(files.sync.lstat('alias').isSymbolicLink());
    assert.strictEqual(await files.read('original'), 'hello');
    assert.strictEqual(files.sync.readdir().length, 2);
  });
});
