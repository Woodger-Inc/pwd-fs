import { strict as assert } from 'node:assert';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createFs, type SymlinkPolicy, type WalkEntry } from '../index';
import { createTmpDir, removeFixtureTree } from '../test-utils';

async function collect(entries: AsyncIterable<WalkEntry>) {
  const result: WalkEntry[] = [];
  for await (const entry of entries) result.push(entry);
  return result;
}

describe('FileSystem', () => {
  describe('#walk', () => {
    it('rejects unknown link policies when iteration starts', async () => {
      const files = createFs();
      const options = { symlinks: 'invalid' as SymlinkPolicy };

      await assert.rejects(files.walk('.', options).next(), TypeError);
      assert.throws(() => files.sync.walk('.', options).next(), TypeError);
    });

    it('requires a directory at the starting path', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.write('file', 'text');
      const error = { code: 'ENOTDIR', path: files.resolve('file') };

      await assert.rejects(files.walk('file').next(), error);
      assert.throws(() => files.sync.walk('file').next(), error);
    });

    it('applies the link policy to the starting directory', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.write('dir/file', '', { parents: true });
      files.sync.symlink('dir', 'link');
      const error = { code: 'ENOTDIR', path: files.resolve('link') };

      await assert.rejects(files.walk('link').next(), error);
      assert.throws(() => files.sync.walk('link').next(), error);

      for (const context of [files, files.sync]) {
        const skipped = await Array.fromAsync(context.walk('link', { symlinks: 'skip' }));
        const followed = await Array.fromAsync(context.walk('link', { symlinks: 'follow' }));

        assert.deepStrictEqual(skipped, []);
        assert.deepStrictEqual(followed.map(entry => entry.path), [path.join('link', 'file')]);
      }
    });

    it('reports paths relative to pwd and depth relative to the walk root', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.mkdir('src/nested');
      files.sync.write('src/nested/file', '');
      const entries = await collect(files.walk('src'));

      assert.deepStrictEqual(entries.map(entry => entry.name), ['nested', 'file']);
      assert.deepStrictEqual(entries.map(entry => entry.depth), [1, 2]);
      assert(entries[0]?.isDirectory());
      assert(entries[1]?.isFile());
      assert.deepStrictEqual(entries.map(entry => entry.type), ['directory', 'file']);
      assert.strictEqual(entries[1]?.path, path.join('src', 'nested', 'file'));
      assert.strictEqual(entries[1]?.absolutePath, files.resolve('src/nested/file'));

      const nested = [...files.at('src').sync.walk()];

      assert.strictEqual(nested[1]?.path, path.join('nested', 'file'));
      assert.strictEqual(nested[1]?.absolutePath, entries[1]?.absolutePath);
      assert.deepStrictEqual(
        [...files.sync.walk('src')].map(entry => entry.path),
        entries.map(entry => entry.path)
      );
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

    it('preserves or skips links and detects cycles when following them', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.symlink('.', 'loop');

      const [link] = await collect(files.walk());

      assert(link?.isSymbolicLink());
      assert.strictEqual(link?.type, 'symlink');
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

      assert.strictEqual(entries.filter(entry => entry.type === 'directory').length, 2);
      assert.strictEqual(entries.filter(entry => entry.type === 'file').length, 2);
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
      assert.throws(
        () => files.sync.walk('.', { signal: controller.signal }).next(),
        { name: 'AbortError' }
      );
    });

    it('skips rejected directories before descending and excludes individual files', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.mkdir('src/ignored');
      files.sync.symlink('src', 'src/ignored/back');
      files.sync.write('src/main.ts', 'source');
      files.sync.write('src/temp', 'temp');

      const options = {
        symlinks: 'follow' as const,
        filter: (entry: WalkEntry) => entry.name !== 'ignored' && entry.name !== 'temp'
      };

      for (const entries of [
        await collect(files.walk('src', options)),
        [...files.sync.walk('src', options)]
      ]) {
        assert.deepStrictEqual(entries.map(entry => entry.path), [path.join('src', 'main.ts')]);
        assert.strictEqual(entries[0]?.type, 'file');
      }
    });

    it('propagates a filter failure during iteration', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.write('file', '');
      const error = new Error('filter failed');
      const filter = () => {
        throw error;
      };

      await assert.rejects(collect(files.walk('.', { filter })), reason => reason === error);
      assert.throws(() => [...files.sync.walk('.', { filter })], reason => reason === error);
    });

    it('excludes relative matches before following links and filtering', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.write('src/lib/main.ts', 'keep', { parents: true });
      files.sync.write('src/lib/main.test.ts', 'skip');
      files.sync.write('src/drafts/page.md', 'skip', { parents: true });
      files.sync.write('src/lib/.git/HEAD', 'skip', { parents: true });
      files.sync.symlink('src', 'src/loop');
      const exclude = ['drafts', '**/.git', '**/*.test.ts', 'loop'] as const;

      for (const context of [files, files.sync]) {
        const inspected: string[] = [];
        const entries = context.walk('src', {
          exclude,
          symlinks: 'follow',
          filter(entry) {
            inspected.push(entry.name);
            return entry.type !== 'file';
          }
        });

        const result = await Array.fromAsync(entries);

        assert.deepStrictEqual(inspected, ['lib', 'main.ts']);
        assert.deepStrictEqual(result.map(entry => entry.path), [path.join('src', 'lib')]);
      }
    });
  });
});
