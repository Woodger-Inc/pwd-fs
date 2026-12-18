import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createFs, type SymlinkPolicy } from '../index';
import { createTmpDir, createFixtureTree, removeFixtureTree } from '../test-utils';

const pfs = createFs();
const itUnix = process.platform === 'win32' ? it.skip : it;

describe('FileSystem', () => {
  describe('#copyInto', () => {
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

    it('copies a file into the target directory', async () => {
      await pfs.copyInto(path.join(tmpDir, 'tings.txt'), path.join(tmpDir, 'digest'));
      const exist = fs.existsSync(path.join(tmpDir, 'digest', 'tings.txt'));

      assert(exist);
    });

    it('copies a directory recursively', async () => {
      const sourceDir = path.join(tmpDir, 'source-tree');
      const targetDir = path.join(tmpDir, 'target');

      createFixtureTree({
        [path.join(sourceDir, 'nested', 'entry.txt')]: {
          type: 'file',
          data: 'nested content'
        },
        [targetDir]: { type: 'directory' }
      });

      await pfs.copyInto(sourceDir, targetDir);
      const content = fs.readFileSync(
        path.join(targetDir, 'source-tree', 'nested', 'entry.txt'),
        'utf8'
      );

      assert.strictEqual(content, 'nested content');
    });

    it('rejects for a missing source', async () => {
      const resourceName = 'fixture-path';

      await assert.rejects(async () => {
        await pfs.copyInto(path.join(tmpDir, resourceName), tmpDir);
      });
    });

    it('rejects when the target already exists', async () => {
      await assert.rejects(async () => {
        await pfs.copyInto(tmpDir, path.dirname(tmpDir));
      });
    });

    it('rejects a throwing filter before replacing a target', async () => {
      const dest = path.join(tmpDir, 'digest');
      const target = path.join(dest, 'tings.txt');
      fs.writeFileSync(target, 'original');
      const failure = new Error('filter failed');

      await assert.rejects(pfs.copyInto(path.join(tmpDir, 'tings.txt'), dest, {
        overwrite: true,
        filter: () => { throw failure; }
      }), (error) => error === failure);

      assert.strictEqual(fs.readFileSync(target, 'utf8'), 'original');
    });

    it('rejects an invalid destination during overwrite checks', async () => {
      await assert.rejects(pfs.copyInto(path.join(tmpDir, 'tings.txt'), 'invalid\0dir', {
        overwrite: true
      }), { code: 'ERR_INVALID_ARG_VALUE' });
    });

    it('preserves the source when a destination directory link aliases its parent', async () => {
      const src = path.join(tmpDir, 'tings.txt');
      const alias = path.join(tmpDir, 'alias');
      createFixtureTree({ [alias]: { type: 'symlink', target: tmpDir } });

      await assert.rejects(pfs.copyInto(src, alias, { overwrite: true }));

      assert.strictEqual(fs.readFileSync(src, 'utf8'), 'fixture content');
    });

    it('rejects a destination below the source before creating a copy', async () => {
      const src = path.join(tmpDir, 'source');
      const dest = path.join(src, 'out');
      fs.mkdirSync(dest, { recursive: true });

      await assert.rejects(pfs.copyInto(src, dest, {
        filter: (entry) => entry === src || entry === dest
      }));

      assert.deepStrictEqual(fs.readdirSync(dest), []);
    });

    itUnix('preserves each source directory mode with an explicit zero mask', async () => {
      const src = path.join(tmpDir, 'source');
      const dest = path.join(tmpDir, 'digest');
      fs.mkdirSync(path.join(src, 'empty'), { recursive: true });
      fs.chmodSync(src, 0o777);
      fs.chmodSync(path.join(src, 'empty'), 0o750);

      await pfs.copyInto(src, dest, { umask: 0o000 });

      assert.strictEqual(fs.statSync(path.join(dest, 'source')).mode & 0o777, 0o777);
      assert.strictEqual(fs.statSync(path.join(dest, 'source', 'empty')).mode & 0o777, 0o750);
    });

    it('replaces an existing target file when overwrite is enabled', async () => {
      fs.writeFileSync(path.join(tmpDir, 'digest', 'tings.txt'), 'old');

      await pfs.copyInto(path.join(tmpDir, 'tings.txt'), path.join(tmpDir, 'digest'), {
        overwrite: true
      });

      const content = fs.readFileSync(path.join(tmpDir, 'digest', 'tings.txt'), 'utf8');

      assert.strictEqual(content, 'fixture content');
    });

    it('replaces a target link without removing the directory it points to', async () => {
      const src = path.join(tmpDir, 'source');
      const dest = path.join(tmpDir, 'digest');
      const target = path.join(dest, 'source');
      const original = path.join(src, 'entry');
      createFixtureTree({
        [original]: { type: 'file', data: 'original' },
        [target]: { type: 'symlink', target: src }
      });

      await pfs.copyInto(src, dest, { overwrite: true });

      assert(fs.lstatSync(target).isDirectory());
      assert.strictEqual(fs.readFileSync(original, 'utf8'), 'original');
      assert.strictEqual(fs.readFileSync(path.join(target, 'entry'), 'utf8'), 'original');
    });

    it('skips matching entries when filter returns false', async () => {
      const destRoot = createTmpDir();

      try {
        await pfs.copyInto(tmpDir, destRoot, {
          overwrite: true,
          filter: (src) => path.basename(src) !== 'tings.txt'
        });

        assert(fs.existsSync(path.join(destRoot, path.basename(tmpDir), 'digest')));
        assert(fs.existsSync(path.join(destRoot, path.basename(tmpDir), 'tings.txt')) === false);
      }
      finally {
        removeFixtureTree(destRoot);
      }
    });

    it('copies target contents for a symbolic link to a file', async () => {
      const linkPath = path.join(tmpDir, 'tings-link');
      createFixtureTree({
        [linkPath]: {
          type: 'symlink',
          target: path.join(tmpDir, 'tings.txt')
        }
      });

      await pfs.copyInto(linkPath, path.join(tmpDir, 'digest'), { symlinks: 'follow' });

      const copiedPath = path.join(tmpDir, 'digest', 'tings-link');

      assert(fs.lstatSync(copiedPath).isFile());
      assert.strictEqual(
        fs.readFileSync(copiedPath, 'utf8'),
        fs.readFileSync(path.join(tmpDir, 'tings.txt'), 'utf8')
      );
    });

    it('copies a file into the target directory synchronously', () => {
      pfs.sync.copyInto(path.join(tmpDir, 'tings.txt'), path.join(tmpDir, 'digest'));

      const exist = fs.existsSync(path.join(tmpDir, 'digest', 'tings.txt'));

      assert(exist);
    });

    it('copies a directory recursively synchronously', () => {
      const sourceDir = path.join(tmpDir, 'source-tree');
      const targetDir = path.join(tmpDir, 'target');

      createFixtureTree({
        [path.join(sourceDir, 'nested', 'entry.txt')]: {
          type: 'file',
          data: 'nested content'
        },
        [targetDir]: { type: 'directory' }
      });

      pfs.sync.copyInto(sourceDir, targetDir);

      const content = fs.readFileSync(
        path.join(targetDir, 'source-tree', 'nested', 'entry.txt'),
        'utf8'
      );

      assert.strictEqual(content, 'nested content');
    });

    it('throws for a missing source synchronously', () => {
      const resourceName = 'fixture-path';

      assert.throws(() => {
        pfs.sync.copyInto(path.join(tmpDir, resourceName), tmpDir);
      });
    });

    it('throws when the target already exists synchronously', () => {
      assert.throws(() => {
        pfs.sync.copyInto(tmpDir, path.dirname(tmpDir));
      });
    });

    it('preserves the source when the replacement target contains it synchronously', () => {
      const src = path.join(tmpDir, 'tree', 'nested', 'tree');
      const file = path.join(src, 'entry');
      createFixtureTree({ [file]: { type: 'file', data: 'original' } });

      assert.throws(() => pfs.sync.copyInto(src, tmpDir, { overwrite: true }));

      assert.strictEqual(fs.readFileSync(file, 'utf8'), 'original');
    });

    it('rejects a link into the source tree synchronously', () => {
      const src = path.join(tmpDir, 'source');
      const dest = path.join(src, 'out');
      const alias = path.join(tmpDir, 'alias');
      createFixtureTree({
        [dest]: { type: 'directory' },
        [alias]: { type: 'symlink', target: dest }
      });

      assert.throws(
        () => pfs.sync.copyInto(src, alias, { filter: (entry) => entry === src || entry === dest })
      );

      assert.deepStrictEqual(fs.readdirSync(dest), []);
    });

    it('replaces a dangling target link without writing through it synchronously', () => {
      const dest = path.join(tmpDir, 'digest');
      const link = path.join(dest, 'tings.txt');
      const missing = path.join(tmpDir, 'missing');
      fs.symlinkSync(missing, link, 'file');

      pfs.sync.copyInto(path.join(tmpDir, 'tings.txt'), dest, { overwrite: true });

      assert(fs.lstatSync(link).isFile());
      assert.strictEqual(fs.readFileSync(link, 'utf8'), 'fixture content');
      assert.strictEqual(fs.existsSync(missing), false);
    });

    itUnix('applies restrictive directory modes after copying children synchronously', () => {
      const src = path.join(tmpDir, 'source');
      const dest = path.join(tmpDir, 'digest');
      createFixtureTree({ [path.join(src, 'entry')]: { type: 'file', data: 'original' } });

      pfs.sync.copyInto(src, dest, { umask: 0o277 });

      assert.strictEqual(fs.statSync(path.join(dest, 'source')).mode & 0o777, 0o500);
      assert.strictEqual(fs.readFileSync(path.join(dest, 'source', 'entry'), 'utf8'), 'original');
    });

    it('replaces an existing target file when overwrite is enabled synchronously', () => {
      fs.writeFileSync(path.join(tmpDir, 'digest', 'tings.txt'), 'old');

      pfs.sync.copyInto(
        path.join(tmpDir, 'tings.txt'),
        path.join(tmpDir, 'digest'),
        { overwrite: true }
      );

      const content = fs.readFileSync(path.join(tmpDir, 'digest', 'tings.txt'), 'utf8');

      assert.strictEqual(content, 'fixture content');
    });

    it('skips matching entries when filter returns false synchronously', () => {
      const destRoot = createTmpDir();

      try {
        pfs.sync.copyInto(tmpDir, destRoot, {
          overwrite: true,
          filter: (src) => path.basename(src) !== 'tings.txt'
        });

        assert(fs.existsSync(path.join(destRoot, path.basename(tmpDir), 'digest')));
        assert(fs.existsSync(path.join(destRoot, path.basename(tmpDir), 'tings.txt')) === false);
      }
      finally {
        removeFixtureTree(destRoot);
      }
    });

    it('copies target contents for a symbolic link to a file synchronously', () => {
      const linkPath = path.join(tmpDir, 'tings-link');
      createFixtureTree({
        [linkPath]: {
          type: 'symlink',
          target: path.join(tmpDir, 'tings.txt')
        }
      });

      pfs.sync.copyInto(linkPath, path.join(tmpDir, 'digest'), { symlinks: 'follow' });

      const copiedPath = path.join(tmpDir, 'digest', 'tings-link');

      assert(fs.lstatSync(copiedPath).isFile());
      assert.strictEqual(
        fs.readFileSync(copiedPath, 'utf8'),
        fs.readFileSync(path.join(tmpDir, 'tings.txt'), 'utf8')
      );
    });
  });

  for (const sync of [false, true]) {
    const api = sync ? 'sync' : 'async';

    for (const method of ['copyTo', 'copyInto'] as const) {
      for (const explicit of [false, true]) {
        const mask = explicit ? 'zero mask' : 'default mask';

        itUnix(`limits modes after root replacement (${method}, ${api}, ${mask})`, async (t) => {
          const files = createFs(createTmpDir());
          t.after(() => removeFixtureTree(files.pwd));
          const context = sync ? files.sync : files;
          files.sync.mkdir('src', { umask: 0o022 });
          files.sync.mkdir('private', { umask: 0o077 });
          files.sync.write('private/data', 'private');
          files.sync.mkdir('out');

          const target = method === 'copyTo' ? 'out/src' : 'out';
          await context[method]('src', target, {
            ...(explicit ? { umask: 0 } : {}),
            filter(source) {
              // Root metadata is collected before the filter gets control.
              if (source === files.resolve('src')) files.sync.rename('private', 'src');
              return true;
            }
          });

          assert.strictEqual(files.sync.read('out/src/data'), 'private');
          assert.strictEqual(files.sync.stat('out/src').mode & 0o777, 0o700);
        });
      }
    }

    itUnix(`retains the original mode limit for a followed directory (${api})`, async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      const context = sync ? files.sync : files;
      files.sync.mkdir('src', { umask: 0o077 });
      files.sync.symlink('src', 'link');

      await context.copyTo('link', 'out', {
        symlinks: 'follow',
        umask: 0,
        filter() {
          files.sync.chmod('src', 0o755);
          return true;
        }
      });

      assert.strictEqual(files.sync.stat('out').mode & 0o777, 0o700);
    });

    itUnix(`masks the source rwx bits for each entry (${api})`, async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      const context = sync ? files.sync : files;
      const mode = (file: string) => files.sync.stat(file).mode & 0o777;
      fs.mkdirSync(files.resolve('reference'));
      fs.writeFileSync(files.resolve('reference/file'), '', { mode: 0o777 });
      files.sync.write('src/bin/run', 'program', { parents: true });
      files.sync.write('src/secret', 'private');

      files.sync.chmod('src', 0o777);
      files.sync.chmod('src/bin', 0o550);
      files.sync.chmod('src/bin/run', 0o755);
      files.sync.chmod('src/secret', 0o600);

      await context.copyTo('src', 'out');

      assert.strictEqual(mode('out'), mode('reference'));
      assert.strictEqual(mode('out/bin'), 0o550 & mode('reference'));
      assert.strictEqual(mode('out/bin/run'), 0o755 & mode('reference/file'));
      assert.strictEqual(mode('out/secret'), 0o600 & mode('reference/file'));
      assert.strictEqual(files.sync.read('out/bin/run'), 'program');
      assert.strictEqual(mode('src/bin'), 0o550);
      assert.strictEqual(mode('src/secret'), 0o600);
    });

    itUnix(`never grants extra permissions when a copy overrides the mask (${api})`, async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      const context = sync ? files.sync : files;
      files.sync.mkdir('out');
      files.sync.write('secret', 'private', { mode: 0o600 });
      files.sync.symlink('secret', 'link');
      files.sync.write('out/link', 'old');

      await context.copyInto('link', 'out', { umask: 0, symlinks: 'follow', overwrite: true });

      assert.strictEqual(files.sync.stat('out/link').mode & 0o777, 0o600);
      assert.strictEqual(files.sync.read('out/link'), 'private');

      files.sync.chmod('secret', 0o755);
      await context.copyTo('secret', 'out/run', { umask: 0o027 });

      assert.strictEqual(files.sync.stat('out/run').mode & 0o777, 0o750);

      await context.copyTo('secret', 'out/restricted', {
        filter(source) {
          fs.chmodSync(source, 0o600);
          return true;
        }
      });

      assert.strictEqual(files.sync.stat('out/restricted').mode & 0o777, 0o600);
    });
  }

  describe('#copyTo', () => {
    it('rejects an unknown link policy before replacing an existing file', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.write('src', 'new');
      files.sync.write('dest', 'keep');
      const options = { overwrite: true, symlinks: 'invalid' as SymlinkPolicy };

      await assert.rejects(files.copyTo('src', 'dest', options), TypeError);
      assert.throws(() => files.sync.copyTo('src', 'dest', options), TypeError);
      assert.strictEqual(files.sync.read('dest'), 'keep');
    });

    itUnix('removes the incomplete file after a read failure', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));

      for (const context of [files, files.sync]) {
        files.sync.write('src', 'data');

        // A directory can be opened for reading on POSIX but fails on the first read.
        const attempt = async () => context.copyTo('src', 'dest', {
          filter() {
            files.sync.remove('src');
            files.sync.mkdir('src');
            return true;
          }
        });

        await assert.rejects(attempt, { code: 'EISDIR' });
        assert.strictEqual(files.sync.exists('dest'), false);

        files.sync.remove('src');
      }
    });

    it('copies empty and multi-buffer files without clobbering collisions', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      const data = Buffer.alloc(2 * 64 * 1024 + 19, 'abcdefghijk');
      files.sync.write('source', data);
      files.sync.write('empty', '');

      for (const context of [files, files.sync]) {
        await context.copyTo('source', 'out');

        assert.deepStrictEqual(files.sync.readBuffer('out'), data);
        await assert.rejects(async () => context.copyTo('empty', 'out'), { code: 'EEXIST' });
        assert.deepStrictEqual(files.sync.readBuffer('out'), data);

        await context.copyTo('empty', 'out', { overwrite: true });

        assert.strictEqual(files.sync.stat('out').size, 0);

        files.sync.remove('out');
      }
    });

    it('uses the exact destination for directories and files', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      await files.mkdir('assets');
      await files.write('assets/logo', 'test');

      await files.copyTo('assets', 'static');

      assert.strictEqual(files.sync.read('static/logo'), 'test');

      files.sync.copyTo('assets/logo', 'renamed');

      assert.strictEqual(await files.read('renamed'), 'test');
      await assert.rejects(files.copyTo('renamed', 'static/logo'), { code: 'EEXIST' });
    });

    it('prevents overwriting an ancestor and copying into an aliased descendant', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      await files.mkdir('src/nested');
      await files.write('src/nested/file', 'original');
      await files.symlink('src/nested', 'alias');
      const code = 'ERR_FS_PATH_OVERLAP';

      await assert.rejects(files.copyTo('src', 'alias/child'), { code });
      assert.throws(
        () => files.sync.copyTo('src/nested/file', 'src', { overwrite: true }),
        { code }
      );
      assert.strictEqual(await files.read('src/nested/file'), 'original');
      assert.strictEqual(await files.exists('src/nested/child'), false);
    });

    it('preserves links by default and skips them on request', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.mkdir('src');
      files.sync.write('target', 'value');
      fs.symlinkSync('../target', files.resolve('src/link'), 'file');

      await files.copyTo('src', 'preserved');

      assert((await files.lstat('preserved/link')).isSymbolicLink());
      assert.strictEqual(files.sync.readlink('preserved/link'), files.sync.readlink('src/link'));

      files.sync.copyTo('src', 'skipped', { symlinks: 'skip' });

      assert.deepStrictEqual(files.sync.readdir('skipped'), []);

      files.sync.remove('target');
      files.sync.copyTo('src/link', 'dangling');

      assert(files.sync.lstat('dangling').isSymbolicLink());
    });

    it('distinguishes directories whose file IDs round to the same number', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.mkdir('src/lib');
      const statSync = fs.statSync;
      const ids = new Map([
        [files.resolve('src'), 2n ** 53n],
        [files.resolve('src/lib'), 2n ** 53n + 1n]
      ]);

      // Simulate adjacent 64-bit file IDs even on filesystems with small inode numbers.
      function stat(file: string, options?: fs.StatOptions) {
        const stats = statSync(file, options);
        const id = ids.get(file);
        if (stats && id !== undefined) stats.ino = options?.bigint ? id : Number(id);
        return stats;
      }

      t.mock.method(fs, 'statSync', stat);
      t.mock.method(fs.promises, 'stat', async (...args: Parameters<typeof stat>) => stat(...args));

      const options = { overwrite: true, symlinks: 'follow' } as const;
      await files.copyTo('src', 'async', options);
      files.sync.copyTo('src', 'sync', options);

      assert.deepStrictEqual(files.sync.readdir('async'), ['lib']);
      assert.deepStrictEqual(files.sync.readdir('sync'), ['lib']);
    });

    it('rejects cycles in follow mode', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      await files.mkdir('src');
      await files.symlink('src', 'src/loop');

      await assert.rejects(files.copyTo('src', 'out', { symlinks: 'follow' }), { code: 'ELOOP' });
      assert.throws(
        () => files.sync.copyTo('src', 'other', { symlinks: 'follow' }),
        { code: 'ELOOP' }
      );
    });

    it('protects followed sources inside a replacement target', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.mkdir('src');
      files.sync.mkdir('out');
      files.sync.write('out/file', 'original');
      files.sync.symlink('out/file', 'src/link');
      const options = { overwrite: true, symlinks: 'follow' } as const;

      await assert.rejects(files.copyTo('src', 'out', options), { code: 'ERR_FS_PATH_OVERLAP' });
      assert.throws(
        () => files.sync.copyTo('src', 'out', options),
        { code: 'ERR_FS_PATH_OVERLAP' }
      );
      assert.strictEqual(files.sync.read('out/file'), 'original');
    });

    it('leaves the destination untouched on cancellation from the filter', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.write('src', 'data');
      files.sync.write('dest', 'old');
      const controller = new AbortController();

      await assert.rejects(files.copyTo('src', 'dest', {
        overwrite: true,
        signal: controller.signal,
        filter() {
          controller.abort();
          return true;
        }
      }), { name: 'AbortError' });

      assert.strictEqual(files.sync.read('dest'), 'old');
    });

    it('keeps the source link target intact when replacing that same path', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.write('source', 'original');
      files.sync.symlink('source', 'alias');
      const code = 'ERR_FS_PATH_OVERLAP';

      await assert.rejects(files.copyTo('alias', 'source', { overwrite: true }), { code });
      assert.throws(() => files.sync.copyTo('alias', 'source', { overwrite: true }), { code });
      assert.strictEqual(await files.read('source'), 'original');
    });

    for (const sync of [false, true]) {
      const api = sync ? 'sync' : 'async';

      it(`keeps the target when the source becomes a file (${api})`, async (t) => {
        const files = createFs(createTmpDir());
        t.after(() => removeFixtureTree(files.pwd));
        const context = sync ? files.sync : files;
        files.sync.mkdir('src');
        files.sync.write('dest', 'keep');

        const attempt = async () => context.copyTo('src', 'dest', {
          overwrite: true,
          filter() {
            files.sync.remove('src');
            files.sync.write('src', 'file');
            return true;
          }
        });

        await assert.rejects(attempt, { code: 'ENOTDIR', path: files.resolve('src') });
        assert.strictEqual(files.sync.read('dest'), 'keep');
      });
    }

    it('reports overlap even when a destination parent has yet to be created', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.mkdir('src');
      const code = 'ERR_FS_PATH_OVERLAP';

      await assert.rejects(files.copyTo('src', 'src/missing/new'), { code });
      assert.throws(() => files.sync.copyTo('src', 'src/missing/new'), { code });
    });

    it('filters links once per entry before following them', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.mkdir('src/excluded');
      files.sync.symlink('src', 'src/excluded/loop');
      files.sync.write('src/keep', 'data');
      fs.symlinkSync(files.resolve('missing'), files.resolve('src/dangling'), 'file');
      files.sync.mkdir('dest');

      for (const context of [files, files.sync]) {
        const visited = new Set<string>();

        await context.copyTo('src', 'dest', {
          overwrite: true,
          symlinks: 'follow',
          filter(source, target) {
            assert(!visited.has(source));
            visited.add(source);

            assert.strictEqual(
              target,
              path.join(files.resolve('dest'), path.relative(files.resolve('src'), source))
            );
            return source !== files.resolve('src/excluded')
              && source !== files.resolve('src/dangling');
          }
        });

        assert.strictEqual(visited.size, 4);
        assert.deepStrictEqual(files.sync.readdir('dest'), ['keep']);
      }
    });

    it('leaves an existing destination intact when a nested filter fails', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.mkdir('src');
      files.sync.write('src/file', 'original');
      files.sync.write('dest', 'keep');
      const failure = new Error('nested filter failed');
      const options = {
        overwrite: true,
        filter(source: string) {
          if (source.endsWith('file')) throw failure;
          return true;
        }
      };

      await assert.rejects(files.copyTo('src', 'dest', options), reason => reason === failure);
      assert.throws(() => files.sync.copyTo('src', 'dest', options), reason => reason === failure);
      assert.strictEqual(await files.read('dest'), 'keep');
    });

    it('creates missing parents only when requested for an exact destination', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.write('src/file', 'hello', { parents: true });
      const code = 'ENOENT';

      await assert.rejects(files.copyTo('src', 'out/nested/tree'), { code });
      assert.throws(() => files.sync.copyTo('src/file', 'out/nested/file'), { code });

      const options = { parents: true, overwrite: true };

      await assert.rejects(files.copyInto('src', 'out', options), { code });
      assert.throws(() => files.sync.copyInto('src', 'out', options), { code });

      await files.copyTo('src', 'out/nested/tree', options);
      files.sync.copyTo('src/file', 'other/nested/file', options);

      assert.strictEqual(files.sync.read('out/nested/tree/file'), 'hello');
      assert.strictEqual(files.sync.read('other/nested/file'), 'hello');
    });

    it('leaves no parents for excluded, missing or cancelled sources', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.write('file', 'data');
      const target = 'out/missing/file';
      const options = { parents: true, filter: () => false };

      await files.copyTo('file', target, options);
      files.sync.copyTo('file', target, options);

      await assert.rejects(files.copyTo('missing', target, { parents: true }), { code: 'ENOENT' });
      assert.throws(
        () => files.sync.copyTo('missing', target, { parents: true }),
        { code: 'ENOENT' }
      );
      const signal = AbortSignal.abort();

      await assert.rejects(
        files.copyTo('file', target, { parents: true, signal }),
        { name: 'AbortError' }
      );
      assert.throws(
        () => files.sync.copyTo('file', target, { parents: true, signal }),
        { name: 'AbortError' }
      );
      assert.strictEqual(files.sync.exists('out'), false);
    });

    it('checks aliases and followed links before creating missing parents', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.mkdir('src');
      files.sync.symlink('src', 'alias');
      const code = 'ERR_FS_PATH_OVERLAP';

      for (const dest of ['src/out/nested/tree', 'alias/out/nested/tree']) {
        await assert.rejects(files.copyTo('src', dest, { parents: true }), { code });
        assert.throws(() => files.sync.copyTo('src', dest, { parents: true }), { code });
      }
      files.sync.mkdir('target');
      files.sync.symlink('target', 'src/link');
      const options = { parents: true, symlinks: 'follow' } as const;

      await assert.rejects(files.copyTo('src', 'target/out/tree', options), { code });
      assert.throws(() => files.sync.copyTo('src', 'target/out/tree', options), { code });
      assert.strictEqual(files.sync.exists('src/out'), false);
      assert.strictEqual(files.sync.exists('target/out'), false);
    });

    it('replaces a non-empty tree but cannot delete the current context', async (t) => {
      const root = createFs(createTmpDir());
      t.after(() => removeFixtureTree(root.pwd));
      const files = root.at('project');
      files.sync.write('old/file', 'keep', { parents: true });
      root.sync.write('source', 'new');
      const options = { overwrite: true };
      const code = 'ERR_FS_PROTECTED_PATH';

      await assert.rejects(files.copyTo('../source', '.', options), { code });
      assert.throws(() => files.sync.copyTo('../source', '.', options), { code });
      assert.strictEqual(files.sync.read('old/file'), 'keep');

      await files.copyTo('../source', 'old', options);

      assert.strictEqual(files.sync.read('old'), 'new');
    });

    it('skips excluded trees and links before filtering and preflight', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.write('src/lib/main.ts', 'keep', { parents: true });
      files.sync.write('src/lib/main.test.ts', 'skip');
      files.sync.write('src/lib/temp.txt', 'filter');
      files.sync.write('src/drafts/a.md', 'skip', { parents: true });
      files.sync.write('src/lib/node_modules/package/file', 'skip', { parents: true });
      files.sync.symlink('src', 'src/loop');
      files.sync.mkdir('out');
      const exclude = ['drafts', '**/*.test.ts', '**/node_modules', 'loop'] as const;

      for (const context of [files, files.sync]) {
        for (const method of ['copyTo', 'copyInto'] as const) {
          const visited: string[] = [];
          const output = method === 'copyTo' ? 'out/named' : 'out/src';
          files.sync.write(output + '/previous', 'old', { parents: true });
          await context[method]('src', method === 'copyTo' ? output : 'out', {
            exclude,
            overwrite: true,
            symlinks: 'follow',
            filter(source) {
              visited.push(path.basename(source));
              return !source.endsWith('.txt');
            }
          });

          assert.deepStrictEqual(
            visited.sort((a, b) => a.localeCompare(b)),
            ['lib', 'main.ts', 'src', 'temp.txt']
          );
          assert.deepStrictEqual(files.sync.readdir(output), ['lib']);
          assert.deepStrictEqual(files.sync.readdir(output + '/lib'), ['main.ts']);
          assert.strictEqual(files.sync.read(output + '/lib/main.ts'), 'keep');
        }
      }
    });

    it('checks the source basename before changing the destination', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.write('src/a.test.ts', 'ignored', { parents: true });
      files.sync.write('out/a.test.ts', 'keep', { parents: true });
      const options = {
        exclude: ['**/*.test.ts', 'src'],
        overwrite: true,
        parents: true,
        filter: () => assert.fail('An excluded source reached the filter')
      };

      for (const context of [files, files.sync]) {
        await context.copyInto('src/a.test.ts', 'out', options);
        await context.copyTo('src', 'out', options);
        await context.copyTo('src/a.test.ts', 'new/file', options);

        assert.strictEqual(files.sync.read('out/a.test.ts'), 'keep');
        assert.strictEqual(files.sync.exists('new'), false);
      }
    });

    it('rejects invalid exclusions before overwriting anything', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.write('source', 'new');
      files.sync.write('dest', 'keep');

      for (const value of ['*.ts', [42]]) {
        const options = { overwrite: true, exclude: value as unknown as string[] };

        await assert.rejects(files.copyTo('source', 'dest', options), TypeError);
        assert.throws(() => files.sync.copyTo('source', 'dest', options), TypeError);
        assert.strictEqual(files.sync.read('dest'), 'keep');
      }
    });
  });
});
