import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, it } from 'node:test';
import { createFs, createTempFs } from './index';
import { createTmpDir, removeFixtureTree } from './test-utils';

describe('createFs', () => {
  it('uses process.cwd() as the default pwd', () => {
    const { pwd } = createFs();

    assert(pwd === process.cwd());
  });

  it('uses an absolute path as pwd', () => {
    const { pwd } = createFs(__dirname);

    assert(pwd === __dirname);
  });

  it('decodes the file URL once and normalizes the directory', () => {
    const pwd = path.resolve('space # %20');
    const files = createFs(pathToFileURL(pwd + path.sep));

    assert.strictEqual(files.pwd, pwd);
    assert.strictEqual(files.sync.at('src').pwd, path.join(pwd, 'src'));
  });

  it('rejects a non-file URL', () => {
    assert.throws(
      () => createFs(new URL('https://example.com/')),
      { code: 'ERR_INVALID_URL_SCHEME' }
    );
  });
});

describe('FileSystem', () => {
  describe('#open', () => {
    it('opens a file in a derived context and closes the handle on scope exit', async () => {
      await using files = await createTempFs();
      const output = files.at('output');
      await output.mkdir();
      let handle: FileHandle;
      {
        await using file = await output.open('data', 'wx+', 0o600);
        handle = file;
        await file.write('abcdef');
        await file.truncate(4);
        await file.sync();

        const buffer = Buffer.alloc(2);
        await file.read(buffer, 0, 2, 1);
        assert.strictEqual(buffer.toString(), 'bc');
      }

      await assert.rejects(handle.stat(), { code: 'EBADF' });
      assert.strictEqual(files.sync.read('output/data'), 'abcd');
    });

    it('uses read-only access by default and preserves native open errors', async () => {
      await using files = await createTempFs();
      await assert.rejects(files.open('missing'), { code: 'ENOENT', path: files.resolve('missing') });
      files.sync.write('data', 'value');
      const flags = fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY;
      await assert.rejects(files.open('data', flags), { code: 'EEXIST' });

      await using file = await files.at('nested').open(files.resolve('data'));
      await assert.rejects(file.write('bad'), { code: 'EBADF' });
      assert.strictEqual(await file.readFile('utf8'), 'value');
    });
  });

  it('reads only supported properties of a shared options object', async () => {
    await using files = await createTempFs();
    const options = {
      signal: new AbortController().signal,
      get unrelated() { return assert.fail('Unexpected option access'); }
    };

    for (const context of [files, files.sync]) {
      await context.write('input', '1', options);
      await context.updateJson('input', Number, value => value + 1, options);
      await context.copyTo('input', 'output', options);
      assert.strictEqual(await context.read('output', options), '2');
      assert.deepStrictEqual(await context.readBuffer('output', options), Buffer.from('2'));
      await context.remove('output', options);
    }
  });

  describe('#resolve', () => {
    it('resolves relative paths against pwd', () => {
      const tmpDir = createTmpDir();

      try {
        const pfs = createFs(tmpDir);
        const resolved = pfs.resolve('./nested/file.txt');

        assert(resolved === path.join(tmpDir, 'nested', 'file.txt'));
      }
      finally {
        removeFixtureTree(tmpDir);
      }
    });

    it('preserves absolute paths outside pwd', () => {
      const tmpDir = createTmpDir();
      const outsidePath = path.resolve(path.dirname(tmpDir), 'outside.txt');

      try {
        const pfs = createFs(tmpDir);
        const resolved = pfs.resolve(outsidePath);

        assert(resolved === outsidePath);
      }
      finally {
        removeFixtureTree(tmpDir);
      }
    });
  });

  describe('#at', () => {
    it('preserves spelling and uses the filesystem case rules for lookups', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.write('Src/ReadMe.txt', 'fixture', { parents: true });
      const name = path.join('Src', 'ReadMe.txt');
      const alias = path.join('Src', 'readme.txt');
      const matches = fs.existsSync(path.join(files.pwd, alias));

      assert.strictEqual(await files.exists(alias), matches);
      assert.strictEqual(files.sync.exists(alias), matches);
      assert.strictEqual(await files.readIfExists(alias), matches ? 'fixture' : undefined);
      assert.deepStrictEqual(files.sync.glob('Src/*.txt'), [name]);
      assert.deepStrictEqual(await Array.fromAsync(files.walk('Src'), entry => entry.path), [name]);
    });

    it('derives independent paths without creating directories', async (t) => {
      const root = createFs(createTmpDir());
      t.after(() => removeFixtureTree(root.pwd));

      const output = root.at('build').at('dist');

      assert.strictEqual(output.pwd, root.resolve('build/dist'));
      assert.strictEqual(root.sync.at('build/dist').pwd, output.sync.pwd);
      assert.strictEqual(await root.exists('build'), false);
      assert(Object.isFrozen(output));
      assert(Object.isFrozen(output.sync));

      await output.mkdir();

      assert.deepStrictEqual(output.sync.readdir(), []);
      assert.deepStrictEqual(await root.readdir(), ['build']);
    });

    it('keeps relative source and destination paths bound to their own directories', async (t) => {
      const root = createFs(createTmpDir());
      t.after(() => removeFixtureTree(root.pwd));
      const src = root.at('src');
      const dest = root.at('dist');
      src.sync.mkdir();
      dest.sync.mkdir();
      await src.write('file', 'hello');

      await src.copyInto('file', dest);

      assert.strictEqual(dest.sync.read('file'), 'hello');

      dest.sync.rename('file', 'renamed');
      src.sync.copyInto('file', dest.sync);

      assert.deepStrictEqual(
        (await dest.readdir()).sort((a, b) => a.localeCompare(b)),
        ['file', 'renamed']
      );
      assert.deepStrictEqual(await src.readdir(), ['file']);
    });
  });
});
