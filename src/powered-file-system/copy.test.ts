import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { pfs } from '../index';
import { createTmpDir, createFixtureTree, removeFixtureTree } from '../test-utils';

/**
 * Covers file and directory copy behavior, including collision handling.
 */
describe('copy', () => {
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
    await pfs.copy(path.join(tmpDir, 'tings.txt'), path.join(tmpDir, 'digest'));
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

    await pfs.copy(sourceDir, targetDir);
    const content = fs.readFileSync(path.join(targetDir, 'source-tree', 'nested', 'entry.txt'), 'utf8');

    assert.strictEqual(content, 'nested content');
  });

  it('rejects for a missing source', async () => {
    const resourceName = 'fixture-path';

    await assert.rejects(async () => {
      await pfs.copy(path.join(tmpDir, resourceName), tmpDir);
    });
  });

  it('rejects when the target already exists', async () => {
    await assert.rejects(async () => {
      await pfs.copy(tmpDir, path.dirname(tmpDir));
    });
  });

  it('rejects a throwing filter before replacing a target', async () => {
    const dest = path.join(tmpDir, 'digest');
    const target = path.join(dest, 'tings.txt');
    fs.writeFileSync(target, 'original');
    const failure = new Error('filter failed');

    await assert.rejects(pfs.copy(path.join(tmpDir, 'tings.txt'), dest, {
      overwrite: true,
      filter: () => { throw failure; }
    }), (error) => error === failure);

    assert.strictEqual(fs.readFileSync(target, 'utf8'), 'original');
  });

  it('rejects an invalid destination during overwrite checks', async () => {
    await assert.rejects(pfs.copy(path.join(tmpDir, 'tings.txt'), 'invalid\0dir', {
      overwrite: true
    }), { code: 'ERR_INVALID_ARG_VALUE' });
  });

  it('preserves the source when a destination directory link aliases its parent', async () => {
    const src = path.join(tmpDir, 'tings.txt');
    const alias = path.join(tmpDir, 'alias');
    createFixtureTree({ [alias]: { type: 'symlink', target: tmpDir } });

    await assert.rejects(pfs.copy(src, alias, { overwrite: true }));

    assert.strictEqual(fs.readFileSync(src, 'utf8'), 'fixture content');
  });

  it('rejects a destination below the source before creating a copy', async () => {
    const src = path.join(tmpDir, 'source');
    const dest = path.join(src, 'out');
    fs.mkdirSync(dest, { recursive: true });

    await assert.rejects(pfs.copy(src, dest, {
      filter: (entry) => entry === src || entry === dest
    }));

    assert.deepStrictEqual(fs.readdirSync(dest), []);
  });

  it('applies the requested mode to copied directories on Unix', { skip: process.platform === 'win32' }, async () => {
    const src = path.join(tmpDir, 'source');
    const dest = path.join(tmpDir, 'digest');
    fs.mkdirSync(path.join(src, 'empty'), { recursive: true });

    await pfs.copy(src, dest, { umask: 0o000 });

    assert.strictEqual(fs.statSync(path.join(dest, 'source')).mode & 0o777, 0o777);
    assert.strictEqual(fs.statSync(path.join(dest, 'source', 'empty')).mode & 0o777, 0o777);
  });

  it('replaces an existing target file when overwrite is enabled', async () => {
    fs.writeFileSync(path.join(tmpDir, 'digest', 'tings.txt'), 'old');

    await pfs.copy(path.join(tmpDir, 'tings.txt'), path.join(tmpDir, 'digest'), {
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

    await pfs.copy(src, dest, { overwrite: true });

    assert(fs.lstatSync(target).isDirectory());
    assert.strictEqual(fs.readFileSync(original, 'utf8'), 'original');
    assert.strictEqual(fs.readFileSync(path.join(target, 'entry'), 'utf8'), 'original');
  });

  it('skips matching entries when filter returns false', async () => {
    const destRoot = createTmpDir();

    try {
      await pfs.copy(tmpDir, destRoot, {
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

    await pfs.copy(linkPath, path.join(tmpDir, 'digest'));

    const copiedPath = path.join(tmpDir, 'digest', 'tings-link');

    assert(fs.lstatSync(copiedPath).isFile());
    assert.strictEqual(
      fs.readFileSync(copiedPath, 'utf8'),
      fs.readFileSync(path.join(tmpDir, 'tings.txt'), 'utf8')
    );
  });

  it('copies a file into the target directory with sync option', () => {
    pfs.copy(path.join(tmpDir, 'tings.txt'), path.join(tmpDir, 'digest'), {
      sync: true
    });

    const exist = fs.existsSync(path.join(tmpDir, 'digest', 'tings.txt'));

    assert(exist);
  });

  it('copies a directory recursively with sync option', () => {
    const sourceDir = path.join(tmpDir, 'source-tree');
    const targetDir = path.join(tmpDir, 'target');

    createFixtureTree({
      [path.join(sourceDir, 'nested', 'entry.txt')]: {
        type: 'file',
        data: 'nested content'
      },
      [targetDir]: { type: 'directory' }
    });

    pfs.copy(sourceDir, targetDir, {
      sync: true
    });

    const content = fs.readFileSync(path.join(targetDir, 'source-tree', 'nested', 'entry.txt'), 'utf8');

    assert.strictEqual(content, 'nested content');
  });

  it('throws for a missing source with sync option', () => {
    const resourceName = 'fixture-path';

    assert.throws(() => {
      pfs.copy(path.join(tmpDir, resourceName), tmpDir, {
        sync: true
      });
    });
  });

  it('throws when the target already exists with sync option', () => {
    assert.throws(() => {
      pfs.copy(tmpDir, path.dirname(tmpDir), {
        sync: true
      });
    });
  });

  it('preserves the source when the replacement target contains it with sync option', () => {
    const src = path.join(tmpDir, 'tree', 'nested', 'tree');
    const file = path.join(src, 'entry');
    createFixtureTree({ [file]: { type: 'file', data: 'original' } });

    assert.throws(() => pfs.copy(src, tmpDir, { sync: true, overwrite: true }));

    assert.strictEqual(fs.readFileSync(file, 'utf8'), 'original');
  });

  it('rejects a link into the source tree with sync option', () => {
    const src = path.join(tmpDir, 'source');
    const dest = path.join(src, 'out');
    const alias = path.join(tmpDir, 'alias');
    createFixtureTree({
      [dest]: { type: 'directory' },
      [alias]: { type: 'symlink', target: dest }
    });

    assert.throws(() => pfs.copy(src, alias, {
      sync: true,
      filter: (entry) => entry === src || entry === dest
    }));

    assert.deepStrictEqual(fs.readdirSync(dest), []);
  });

  it('replaces a dangling target link without writing through it with sync option', () => {
    const dest = path.join(tmpDir, 'digest');
    const link = path.join(dest, 'tings.txt');
    const missing = path.join(tmpDir, 'missing');
    fs.symlinkSync(missing, link, 'file');

    pfs.copy(path.join(tmpDir, 'tings.txt'), dest, { sync: true, overwrite: true });

    assert(fs.lstatSync(link).isFile());
    assert.strictEqual(fs.readFileSync(link, 'utf8'), 'fixture content');
    assert.strictEqual(fs.existsSync(missing), false);
  });

  it('applies a restrictive directory mode after copying children with sync option on Unix', {
    skip: process.platform === 'win32'
  }, () => {
    const src = path.join(tmpDir, 'source');
    const dest = path.join(tmpDir, 'digest');
    createFixtureTree({ [path.join(src, 'entry')]: { type: 'file', data: 'original' } });

    pfs.copy(src, dest, { sync: true, umask: 0o277 });

    assert.strictEqual(fs.statSync(path.join(dest, 'source')).mode & 0o777, 0o500);
    assert.strictEqual(fs.readFileSync(path.join(dest, 'source', 'entry'), 'utf8'), 'original');
  });

  it('replaces an existing target file when overwrite is enabled with sync option', () => {
    fs.writeFileSync(path.join(tmpDir, 'digest', 'tings.txt'), 'old');

    pfs.copy(path.join(tmpDir, 'tings.txt'), path.join(tmpDir, 'digest'), {
      sync: true,
      overwrite: true
    });

    const content = fs.readFileSync(path.join(tmpDir, 'digest', 'tings.txt'), 'utf8');

    assert.strictEqual(content, 'fixture content');
  });

  it('skips matching entries when filter returns false with sync option', () => {
    const destRoot = createTmpDir();

    try {
      pfs.copy(tmpDir, destRoot, {
        sync: true,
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

  it('copies target contents for a symbolic link to a file with sync option', () => {
    const linkPath = path.join(tmpDir, 'tings-link');
    createFixtureTree({
      [linkPath]: {
        type: 'symlink',
        target: path.join(tmpDir, 'tings.txt')
      }
    });

    pfs.copy(linkPath, path.join(tmpDir, 'digest'), {
      sync: true
    });

    const copiedPath = path.join(tmpDir, 'digest', 'tings-link');

    assert(fs.lstatSync(copiedPath).isFile());
    assert.strictEqual(
      fs.readFileSync(copiedPath, 'utf8'),
      fs.readFileSync(path.join(tmpDir, 'tings.txt'), 'utf8')
    );
  });
});
