import { strict as assert } from 'node:assert';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  createFs,
  createTempFs,
  type TemporaryFileSystem,
  type TemporaryFileSystemSync
} from './index';
import { createTmpDir, removeFixtureTree } from './test-utils';

describe('createTempFs', () => {
  it('creates standalone temporary contexts inside the system temp directory', async () => {
    const system = createFs(tmpdir());
    let directory: string;
    {
      await using files = await createTempFs();
      directory = files.pwd;

      assert.strictEqual(path.dirname(directory), system.pwd);
      assert(path.basename(directory).startsWith('pwd-fs-'));

      await files.write('example', 'text');

      assert(await system.isFile(files.resolve('example')));
    }

    assert.strictEqual(await system.exists(directory), false);
  });
});

describe('FileSystem', () => {
  describe('#tempDir', () => {
    it('creates unique disposable child contexts and keeps the parent intact', async (t) => {
      const parent = createFs(createTmpDir());
      t.after(() => removeFixtureTree(parent.pwd));
      parent.sync.write('keep', 'original');
      {
        await using first: TemporaryFileSystem = await parent.tempDir('build-');
        await using second = await parent.tempDir('build-');

        assert(Object.isFrozen(first));
        assert.strictEqual(path.dirname(first.pwd), parent.pwd);
        assert(path.basename(first.pwd).startsWith('build-'));
        assert.notStrictEqual(first.pwd, second.pwd);

        await first.at('nested').write('data', 'text', { parents: true });

        assert.strictEqual(first.sync.read('nested/data'), 'text');

        await first.symlink('../keep', 'link');

        await assert.rejects(
          first.remove('.', { recursive: true }),
          { code: 'ERR_FS_PROTECTED_PATH' }
        );
        await second.write('discard', '');
        await second.remove('discard');

        assert.deepStrictEqual(second.sync.readdir(), []);
      }

      assert.deepStrictEqual(await parent.readdir(), ['keep']);
      assert.strictEqual(await parent.read('keep'), 'original');
    });

    it('removes the entire directory on asynchronous failure', async (t) => {
      const parent = createFs(createTmpDir());
      t.after(() => removeFixtureTree(parent.pwd));
      const failure = new Error('build failed');

      await assert.rejects(async () => {
        await using files = await parent.tempDir();
        await files.writeJson('dir/config.json', { port: 8080 }, { parents: true });
        throw failure;
      }, reason => reason === failure);

      assert.deepStrictEqual(parent.sync.readdir(), []);
    });

    it('provides a frozen synchronous context and cleans up on return and throw', (t) => {
      const parent = createFs(createTmpDir()).sync;
      t.after(() => removeFixtureTree(parent.pwd));
      function build() {
        using files: TemporaryFileSystemSync = parent.tempDir('work-');

        assert(Object.isFrozen(files));
        assert.strictEqual(path.dirname(files.pwd), parent.pwd);
        assert(path.basename(files.pwd).startsWith('work-'));

        files.write('nested/log', 'done', { parents: true });
        return files.read('nested/log');
      }

      assert.strictEqual(build(), 'done');
      assert.deepStrictEqual(parent.readdir(), []);
      assert.throws(() => {
        using files = parent.tempDir();
        files.write('partial', 'unfinished');
        throw new Error('cancelled');
      }, /cancelled/);

      assert.deepStrictEqual(parent.readdir(), []);
    });

    it('requires an existing parent and a single name fragment', async (t) => {
      const parent = createFs(createTmpDir());
      t.after(() => removeFixtureTree(parent.pwd));

      await assert.rejects(parent.at('missing').tempDir(), { code: 'ENOENT' });
      assert.throws(() => parent.sync.at('missing').tempDir(), { code: 'ENOENT' });

      const prefixes = [
        '',
        '.',
        '..',
        '../escape',
        'sub/prefix',
        'sub\\prefix',
        'C:prefix',
        'bad\0name'
      ];

      for (const prefix of prefixes) {
        await assert.rejects(parent.tempDir(prefix), TypeError);
        assert.throws(() => parent.sync.tempDir(prefix), TypeError);
      }

      assert.deepStrictEqual(parent.sync.readdir(), []);
    });
  });
});
