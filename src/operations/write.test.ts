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

describe('conditional writes', () => {
  it('compares encoded bytes without replacing or touching identical files', async (t) => {
    const files = createFs(createTmpDir());
    t.after(() => removeFixtureTree(files.pwd));
    const file = 'out/nested/image';
    const options = { parents: true, ifChanged: true };
    const bytes = new Uint8Array([0, 255]);
    await assert.rejects(files.write(file, bytes), { code: 'ENOENT' });
    assert.throws(() => files.sync.write(file, bytes), { code: 'ENOENT' });
    assert.strictEqual(await files.write(file, bytes, options), 'written');
    fs.utimesSync(files.resolve(file), 1, 1);
    const before = files.sync.stat(file);
    assert.strictEqual(await files.write(file, '00ff', { ...options, encoding: 'hex', atomic: true }), 'unchanged');
    assert.strictEqual(files.sync.write(file, bytes, options), 'unchanged');
    const after = files.sync.stat(file);
    assert.strictEqual(after.mtimeMs, before.mtimeMs);
    assert.strictEqual(after.ino, before.ino);
    assert.strictEqual(files.sync.write(file, 'ab', { ...options, atomic: true }), 'written');
    assert.strictEqual(await files.read(file), 'ab');
    assert.strictEqual(await files.write(file, 'ab'), 'written');
    assert.strictEqual(await files.write(file, '', options), 'written');
    assert.strictEqual(files.sync.write(file, '', options), 'unchanged');
  });

  it('checks flags and cancellation before creating parents', async (t) => {
    const files = createFs(createTmpDir());
    t.after(() => removeFixtureTree(files.pwd));
    const options = { parents: true, ifChanged: true };
    for (const flag of ['a', 'wx']) {
      await assert.rejects(files.write('out/file', 'x', { ...options, flag }), TypeError);
      assert.throws(() => files.sync.write('out/file', 'x', { ...options, flag }), TypeError);
    }
    const signal = AbortSignal.abort();
    await assert.rejects(files.write('out/file', 'x', { ...options, signal }), { name: 'AbortError' });
    assert.throws(() => files.sync.write('out/file', 'x', { ...options, signal }), { name: 'AbortError' });
    assert.strictEqual(files.sync.exists('out'), false);
    assert.strictEqual(files.sync.write('out/file', 'x', { parents: true, flag: 'wx' }), 'written');
    await assert.rejects(files.write('out/file', 'x', { parents: true, flag: 'wx' }), { code: 'EEXIST' });
  });

  it('follows ordinary links but still rejects atomic writes to identical link targets', async (t) => {
    const files = createFs(createTmpDir());
    t.after(() => removeFixtureTree(files.pwd));
    files.sync.write('text', 'same');
    files.sync.symlink('text', 'link');
    const options = { ifChanged: true, atomic: true };
    const code = 'ERR_FS_ATOMIC_TARGET';
    assert.strictEqual(await files.write('link', 'same', { ifChanged: true }), 'unchanged');
    await assert.rejects(files.write('link', 'same', options), { code });
    assert.throws(() => files.sync.write('link', 'same', options), { code });
    assert(files.sync.lstat('link').isSymbolicLink());
  });

  it('uses walk paths directly between source and output contexts', async (t) => {
    const files = createFs(createTmpDir());
    t.after(() => removeFixtureTree(files.pwd));
    const src = files.at('src');
    const dist = files.at('dist');
    src.sync.write('nested/file.ts', 'hello', { parents: true });
    for (const result of ['written', 'unchanged']) {
      for await (const entry of src.walk()) {
        if (entry.type !== 'file') continue;
        const data = await src.read(entry.path);
        const output = entry.path.replace(/\.ts$/, '.js');
        assert.strictEqual(await dist.write(output, data, { parents: true, ifChanged: true }), result);
      }
      assert.strictEqual(await dist.read('nested/file.js'), 'hello');
      assert.strictEqual(src.sync.exists('nested/file.js'), false);
    }
  });
});
