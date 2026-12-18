import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { createFs, type WalkEntry } from '../index';
import { createTmpDir, removeFixtureTree } from '../test-utils';

async function collect(entries: AsyncIterable<WalkEntry>) {
  const result: WalkEntry[] = [];
  for await (const entry of entries) result.push(entry);
  return result;
}

describe('walk', () => {
  it('yields absolute paths below the root with depth and type information', async (t) => {
    const files = createFs(createTmpDir());
    t.after(() => removeFixtureTree(files.pwd));
    files.sync.mkdir('src/nested');
    files.sync.write('src/nested/file', '');
    const entries = await collect(files.walk('src'));
    assert.deepStrictEqual(entries.map(entry => entry.name), ['nested', 'file']);
    assert.deepStrictEqual(entries.map(entry => entry.depth), [1, 2]);
    assert(entries[0]?.isDirectory());
    assert(entries[1]?.isFile());
    assert.strictEqual(entries[1]?.path, files.resolve('src/nested/file'));
    assert.deepStrictEqual([...files.sync.walk('src')].map(entry => entry.path), entries.map(entry => entry.path));
  });

  it('limits depth and rejects invalid limits', async (t) => {
    const files = createFs(createTmpDir());
    t.after(() => removeFixtureTree(files.pwd));
    files.sync.mkdir('one/two/three');
    assert.deepStrictEqual([...files.sync.walk('.', { maxDepth: 0 })], []);
    const entries = await collect(files.walk('.', { maxDepth: 1 }));
    assert.deepStrictEqual(entries.map(entry => entry.name), ['one']);
    await assert.rejects(collect(files.walk('.', { maxDepth: -1 })), RangeError);
    assert.throws(() => [...files.sync.walk('.', { maxDepth: 0.5 })], RangeError);
  });

  it('preserves links by default, skips them on request and detects cycles when following', async (t) => {
    const files = createFs(createTmpDir());
    t.after(() => removeFixtureTree(files.pwd));
    files.sync.symlink('.', 'loop');

    assert((await collect(files.walk()))[0]?.isSymbolicLink());
    assert.deepStrictEqual([...files.sync.walk('.', { symlinks: 'skip' })], []);
    await assert.rejects(collect(files.walk('.', { symlinks: 'follow' })), { code: 'ELOOP' });
    assert.throws(() => [...files.sync.walk('.', { symlinks: 'follow' })], { code: 'ELOOP' });
  });

  it('allows independent links to the same directory', async (t) => {
    const files = createFs(createTmpDir());
    t.after(() => removeFixtureTree(files.pwd));
    files.sync.mkdir('src');
    files.sync.mkdir('shared');
    files.sync.write('shared/file', '');
    files.sync.symlink('shared', 'src/a');
    files.sync.symlink('shared', 'src/b');

    const entries = await collect(files.walk('src', { symlinks: 'follow' }));
    assert.strictEqual(entries.filter(entry => entry.isFile()).length, 2);
  });

  it('observes cancellation between entries', async (t) => {
    const files = createFs(createTmpDir());
    t.after(() => removeFixtureTree(files.pwd));
    files.sync.mkdir('one/two');
    const controller = new AbortController();
    const iterator = files.walk('.', { signal: controller.signal });
    assert(!(await iterator.next()).done);
    controller.abort();
    await assert.rejects(iterator.next(), { name: 'AbortError' });
    assert.throws(() => files.sync.walk('.', { signal: controller.signal }).next(), { name: 'AbortError' });
  });
});
