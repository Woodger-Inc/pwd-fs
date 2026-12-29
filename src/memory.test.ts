import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createMemoryFs, createTempFs, type FileSystem, type MemoryFiles } from './index';

describe('createMemoryFs', () => {
  it('loads memfs only when the first memory volume is created', () => {
    execFileSync(process.execPath, ['--input-type=commonjs', '-e', `
      const { strict: assert } = require('node:assert');
      const { createFs, createMemoryFs } = require('pwd-fs');
      const dependency = require.resolve('memfs');
      createFs().sync.stat('.');
      assert.equal(require.cache[dependency], undefined);
      createMemoryFs();
      assert.ok(require.cache[dependency]);
    `]);
  });

  it('seeds text, byte views and empty directories on a private volume', async () => {
    const bytes = new Uint8Array([0, 1, 2, 3]);
    const initial: MemoryFiles = {
      'package.json': '{"name":"example"}',
      'src/index.ts': 'export const value = 42;',
      'assets/data': bytes.subarray(1, 3),
      'dist': null
    };
    const files: FileSystem = createMemoryFs(initial);
    bytes.fill(0);
    assert(Object.isFrozen(files));
    assert(Object.isFrozen(files.sync));
    assert.strictEqual(files.pwd, path.resolve(path.sep));
    assert.strictEqual(await files.realpath('src/index.ts'), files.resolve('src/index.ts'));
    assert.strictEqual((await files.statfs()).frsize, files.sync.statfs().bsize);
    assert.deepStrictEqual(await files.readJson('package.json'), { name: 'example' });
    assert.deepStrictEqual(files.sync.readBuffer('assets/data'), Buffer.from([1, 2]));
    assert.deepStrictEqual(files.sync.readdir('dist'), []);
    await files.copyTo('src/index.ts', 'dist/index.ts');
    assert.strictEqual(await files.at('dist').read('index.ts'), 'export const value = 42;');
    assert.throws(() => files.sync.emptyDir('.'), { code: 'ERR_FS_PROTECTED_PATH' });
  });

  it('rejects conflicting seed entries instead of silently overwriting files', () => {
    assert.throws(() => createMemoryFs({ file: 'first', './file': 'second' }), { code: 'EEXIST' });
    assert.throws(() => createMemoryFs({ file: 'first', 'file/sub': 'data' }));
    assert.throws(() => createMemoryFs({ file: 1 as never }), TypeError);
    assert.throws(() => createMemoryFs('text' as never), TypeError);
  });

  it('keeps absolute paths, streams and links on the selected volume', async () => {
    await using disk = await createTempFs();
    await disk.write('data', 'native');
    const memory = createMemoryFs().at(disk.pwd);
    assert.strictEqual(await memory.readIfExists('data'), undefined);
    await memory.write(disk.resolve('data'), 'memory', { parents: true });
    await memory.symlink('data', 'link');
    await memory.write('copy', memory.createReadStream('link'));
    assert.strictEqual(memory.sync.read('copy'), 'memory');
    const snapshot = await memory.openBlob('copy');
    memory.sync.write('copy', 'changed');
    assert.strictEqual(await snapshot.text(), 'memory');
    assert.strictEqual(await disk.read('data'), 'native');
    assert.deepStrictEqual(disk.sync.readdir(), ['data']);
    await assert.rejects(memory.open('data'), { code: 'ENOTSUP', path: disk.resolve('data') });
    await memory.remove('data');
    assert.strictEqual(await memory.readIfExists('link'), undefined);
    assert.strictEqual(disk.sync.read('data'), 'native');
  });

  it('serializes updates across views but isolates identical paths on different volumes', async () => {
    const a = createMemoryFs({ 'src/data': 'a' });
    const b = createMemoryFs({ 'src/data': 'b' });
    await a.at('src').update('data', async text => {
      assert.throws(() => a.sync.update('src/data', () => 'busy'), { code: 'ERR_FS_UPDATE_BUSY' });
      b.sync.update('src/data', value => value + '1');
      await b.update('src/data', value => value + '2');
      return text + '!';
    });
    assert.strictEqual(await a.read('src/data'), 'a!');
    assert.strictEqual(await b.read('src/data'), 'b12');
  });

  it('removes a directory after atomic replacement only once it is actually empty', async () => {
    const files = createMemoryFs({ 'work/data': 'old' });
    await files.write('work/data', 'new', { atomic: true });
    assert.throws(() => files.sync.remove('work'), { code: 'ENOTEMPTY' });
    assert.strictEqual(files.sync.read('work/data'), 'new');
    await files.remove('work', { recursive: true });
    assert.strictEqual(files.sync.exists('work'), false);
  });

  it('moves the link itself, including when replacing an entry or moving a dangling link', async () => {
    const files = createMemoryFs({ target: 'keep', dest: 'old' });
    await files.symlink('target', 'link');
    await files.move('link', 'dest', { overwrite: true });
    assert(files.sync.lstat('dest').isSymbolicLink());
    assert.strictEqual(files.sync.read('target'), 'keep');
    assert.strictEqual(files.sync.exists('link'), false);
    files.sync.remove('target');
    files.sync.rename('dest', 'dangling');
    assert.strictEqual(files.sync.readlink('dangling'), files.resolve('target'));
    assert.deepStrictEqual(files.sync.readdir(), ['dangling']);
  });

  it('rejects foreign destinations before changing either volume', async () => {
    await using disk = await createTempFs();
    const memory = createMemoryFs({ 'src/file': 'source', dist: null });
    const src = memory.at('src');
    const other = createMemoryFs({ dist: null }).at('dist');
    await assert.rejects(src.copyInto('file', other), { code: 'EXDEV' });
    assert.throws(() => src.sync.copyInto('file', disk.sync), { code: 'EXDEV' });
    await assert.rejects(disk.planChanges(src), { code: 'EXDEV' });
    assert.throws(() => src.sync.planChanges(other.sync), { code: 'EXDEV' });
    await assert.rejects(src.syncTo(disk, { prune: true }), { code: 'EXDEV' });
    assert.throws(() => disk.sync.syncTo(src.sync), { code: 'EXDEV' });
    assert.deepStrictEqual(await memory.readdir('dist'), []);
    assert.deepStrictEqual(await disk.readdir(), []);
    assert.deepStrictEqual(await other.readdir(), []);
    assert.strictEqual(await src.read('file'), 'source');
  });

  it('reports changes only from the watched volume', { timeout: 5000 }, async () => {
    const files = createMemoryFs({ src: null });
    const watcher = files.watch('src');
    try {
      const pending = watcher.next();
      createMemoryFs({ src: null }).sync.write('src/unrelated', '');
      files.sync.write('src/new', '');
      assert.deepStrictEqual((await pending).value, { type: 'change', path: path.join('src', 'new') });
    }
    finally {
      await watcher.return?.();
    }
  });
});
