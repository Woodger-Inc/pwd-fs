import { strict as assert } from 'node:assert';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createFs, type FileSystem, type GlobOptions } from '../index';
import { createTmpDir, removeFixtureTree } from '../test-utils';

async function checkMatches(
  files: FileSystem,
  pattern: string | readonly string[],
  expected: string[],
  options?: GlobOptions
) {
  const matches = await Array.fromAsync(files.glob(pattern, options));
  const sync = files.sync.glob(pattern, options);
  const compare = (a: string, b: string) => a.localeCompare(b);
  assert.deepStrictEqual(matches.sort(compare), expected.toSorted(compare));
  assert.deepStrictEqual(sync.sort(compare), matches);
}

describe('FileSystem', () => {
  describe('#glob', () => {
    it('matches one or more patterns relative to the calling context', async (t) => {
      const project = createFs(createTmpDir());
      t.after(() => removeFixtureTree(project.pwd));
      const src = project.at('src');
      src.sync.write('lib/main.ts', 'source', { parents: true });
      src.sync.write('lib/main.test.ts', 'test');
      src.sync.write('lib/other.js', 'js');
      src.sync.write('node_modules/ignored.ts', 'dependency', { parents: true });
      src.sync.write('index.ts', 'index');
      project.sync.write('outside.ts', 'outside');

      const patterns = ['**/*.ts', 'lib/*.js'] as const;
      const exclude = ['**/*.test.ts', '**/node_modules/**'] as const;
      await checkMatches(
        src,
        patterns,
        ['index.ts', path.join('lib', 'main.ts'), path.join('lib', 'other.js')],
        { exclude }
      );
      await checkMatches(project, 'src/lib/*.js', [path.join('src', 'lib', 'other.js')]);
      await checkMatches(src, 'index.ts', ['index.ts']);
      await checkMatches(src, '**/*.missing', []);

      for await (const file of src.glob('lib/*.ts', { exclude })) {
        assert.strictEqual(await src.read(file), 'source');
      }
    });

    it('distinguishes files, directories and links with the same suffix', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.write('file.ts', 'source');
      files.sync.mkdir('dir.ts');
      files.sync.symlink('file.ts', 'alias.ts');
      await checkMatches(files, '*.ts', ['file.ts', 'dir.ts', 'alias.ts']);
      await checkMatches(files, '*.ts', ['file.ts'], { type: 'file' });
      await checkMatches(files, '*.ts', ['dir.ts'], { type: 'directory' });
      await checkMatches(files, '*.ts', ['alias.ts'], { type: 'symlink' });
      await checkMatches(files, '*.ts', [], { type: 'other' });
      const invalid = { type: 'unknown' } as unknown as GlobOptions;

      await assert.rejects(files.glob('*', invalid).next(), TypeError);
      assert.throws(() => files.sync.glob('*', invalid), TypeError);
    });

    it('checks cancellation before the search and between matches', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.write('a', '');
      files.sync.write('b', '');
      const controller = new AbortController();
      const { signal } = controller;
      const iterator = files.glob('*', { signal });

      assert.strictEqual((await iterator.next()).done, false);

      controller.abort();

      await assert.rejects(iterator.next(), { name: 'AbortError' });
      await assert.rejects(files.glob('nothing', { signal }).next(), { name: 'AbortError' });
      assert.throws(() => files.sync.glob('*', { signal }), { name: 'AbortError' });
    });
  });
});
