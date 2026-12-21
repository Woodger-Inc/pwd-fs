import { strict as assert } from 'node:assert';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createTempFs, type Manifest } from '../index';
import { fileSystemCases } from '../test-utils';

describe('Directory snapshots and manifests', () => {
  it('compares captured trees after removal and distinguishes every change type', async () => {
    await using root = await createTempFs();
    const dir = root.at('data');
    const settings = { hash: true, exclude: ['skip'] };
    dir.sync.mkdir('skip');
    dir.sync.write('skip/ignored', 'x');
    dir.sync.write('type', 'x');
    dir.sync.write('old', 'x');
    dir.sync.write('text', 'a');
    dir.sync.utimes('text', 10, 10);
    const before = await root.snapshot('data', settings);
    assert.deepStrictEqual(before, dir.sync.snapshot('.', settings));
    assert(Object.isFrozen(before.entries));
    assert.deepStrictEqual(before.entries.map(e => e.path), ['old', 'text', 'type']);
    dir.sync.remove('old');
    dir.sync.remove('type');
    dir.sync.mkdir('type');
    dir.sync.write('text', 'b');
    dir.sync.utimes('text', 10, 10);
    dir.sync.write('new', 'x');
    const after = dir.sync.snapshot('.', settings);
    await root.remove('data', { recursive: true });
    assert.deepStrictEqual(root.diff(before, after), [
      { path: 'new', type: 'added' },
      { path: 'old', type: 'removed' },
      { path: 'text', type: 'modified' },
      { path: 'type', type: 'typeChanged' }
    ]);
  });

  it('uses metadata by default and ignores timestamp-only changes with hashes', async () => {
    await using root = await createTempFs();
    root.sync.write('file', 'body');
    const fast = root.sync.snapshot();
    const full = await root.snapshot('.', { hash: true });
    root.sync.utimes('file', 10, 10);
    assert.strictEqual(root.sync.diff(fast, root.sync.snapshot())[0]?.type, 'modified');
    assert.deepStrictEqual(root.diff(full, await root.snapshot('.', { hash: true })), []);
  });

  it('reproduces JSON across roots and reports content, structure and name changes', async () => {
    await using root = await createTempFs();
    root.sync.mkdir('a/empty');
    root.sync.write('a/file', 'abc');
    root.sync.write('a/nested/old', 'gone', { parents: true });
    const expected: Manifest = await root.manifest('a');
    assert.deepStrictEqual(expected.entries.map(e => e.path), ['empty', 'file', 'nested', 'nested/old']);
    assert.deepStrictEqual(expected.entries[1], {
      path: 'file', type: 'file', size: 3,
      hash: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    });
    root.sync.copyTo('a', 'b');
    root.sync.utimes('b/file', 1, 1);
    assert.strictEqual(JSON.stringify(root.sync.manifest('b')), JSON.stringify(expected));
    const parsed: unknown = JSON.parse(JSON.stringify(expected));
    assert((await root.verify(parsed, 'b')).valid);
    root.sync.write('b/file', 'xyz');
    root.sync.remove('b/empty');
    root.sync.write('b/empty', '');
    root.sync.rename('b/nested/old', 'b/nested/new');
    assert.deepStrictEqual(root.sync.verify(parsed, 'b'), {
      valid: false, missing: ['nested/old'], unexpected: ['nested/new'], modified: ['empty', 'file']
    });
  });

  it('captures links as entries and never descends through them', async () => {
    await using root = await createTempFs();
    root.sync.mkdir('tree');
    root.sync.symlink('tree', 'tree/cycle');
    const listing = await root.manifest('tree');
    assert.deepStrictEqual(listing.entries, [{
      path: 'cycle', type: 'symlink', target: root.sync.readlink('tree/cycle')
    }]);
    root.sync.write('tree/new', 'abc');
    assert((await root.verify(listing, 'tree', { exclude: ['new'] })).valid);
    const file = path.join('tree', 'cycle');
    for (const { files, assertError } of fileSystemCases(root)) {
      await assertError(() => files.snapshot(file), { code: 'ENOTDIR' });
      await assertError(() => files.manifest('.', { signal: AbortSignal.abort() }), { name: 'AbortError' });
      for (const value of [null, { ...listing, version: 2 }, { ...listing, entries: [
        ...listing.entries, ...listing.entries
      ] }, { ...listing, entries: [{ path: '../file', type: 'directory' }] }]) {
        await assertError(() => files.verify(value, 'missing'), { name: 'TypeError' });
      }
    }
  });
});
