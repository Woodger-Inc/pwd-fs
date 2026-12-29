import { strict as assert } from 'node:assert';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createTempFs } from '../index';
import { fileSystemCases } from '../test-utils';

describe('Directory synchronization', () => {
  it('previews creation without side effects and leaves unchanged files alone', async () => {
    await using root = await createTempFs();
    root.sync.mkdir('src/empty');
    root.sync.write('src/file', 'first');
    for (const { api, files, assertError } of fileSystemCases(root.at('src'))) {
      const dest = root.at(api);
      const plan = await files.planChanges(dest);
      assert.strictEqual(dest.sync.exists('.'), false);
      assert.deepStrictEqual(plan.changes.map(e => e.path), ['.', 'empty', 'file']);
      assert(Object.isFrozen(plan.changes));
      assert(Object.isFrozen(plan.changes[0]));
      assert.deepStrictEqual((await plan.apply()).applied, plan.changes);
      await assertError(() => plan.apply(), { code: 'ERR_FS_STALE_PLAN' });
      assert(dest.sync.isDirectory('empty'));
      dest.sync.utimes('file', 1, 1);
      dest.sync.write('extra', 'keep');
      assert.deepStrictEqual((await files.syncTo('../' + api)).applied, []);
      assert.strictEqual(dest.sync.stat('file').mtimeMs, 1000);
      dest.sync.write('file', 'other');
      const result = await files.syncTo(dest);
      assert.deepStrictEqual(result.applied, [{ type: 'update', entryType: 'file', path: 'file' }]);
      assert.strictEqual(dest.sync.read('file'), 'first');
      assert.strictEqual(dest.sync.read('extra'), 'keep');
    }
  });

  it('prunes bottom up and protects excluded descendants and their ancestors', async () => {
    await using root = await createTempFs();
    root.sync.mkdir('src');
    root.sync.write('src/private', 'keep out');
    for (const { api, files } of fileSystemCases(root.at('src'))) {
      const dest = root.at(api);
      dest.sync.write('old/dir/child', 'remove', { parents: true });
      dest.sync.write('old/private', 'retain');
      const exclude = ['**/private'];
      const preview = await files.planChanges(dest, { prune: true, exclude });
      exclude.length = 0;
      assert.deepStrictEqual(preview.changes.map(e => e.path), [
        path.join('old', 'dir', 'child'), path.join('old', 'dir')
      ]);
      await preview.apply();
      assert.strictEqual(dest.sync.read('old/private'), 'retain');
      assert.strictEqual(dest.sync.exists('private'), false);
      assert.strictEqual(dest.sync.exists('old/dir'), false);
    }
  });

  it('requires explicit pruning for type conflicts and refuses to erase exclusions', async () => {
    await using root = await createTempFs();
    root.sync.write('src/item', 'new', { parents: true });
    for (const { api, files, assertError } of fileSystemCases(root.at('src'))) {
      const dest = root.at(api);
      dest.sync.write('item/keep', 'old', { parents: true });
      await assertError(() => files.syncTo(dest), { code: 'ERR_FS_SYNC_CONFLICT' });
      await assertError(() => files.syncTo(dest, { prune: true, exclude: ['item/keep'] }),
        { code: 'ERR_FS_SYNC_CONFLICT' });
      assert.strictEqual(dest.sync.read('item/keep'), 'old');
      await files.syncTo(dest, { prune: true });
      assert.strictEqual(dest.sync.read('item'), 'new');
    }
  });

  it('rejects overlap through parent aliases, stale content on either side and cancellation', async () => {
    await using root = await createTempFs();
    root.sync.write('src/source', 'first', { parents: true });
    root.sync.symlink('src', 'alias');
    for (const { api, files, assertError } of fileSystemCases(root.at('src'))) {
      const dest = root.at(api);
      dest.sync.mkdir();
      await assertError(() => files.syncTo('nested'), { code: 'ERR_FS_PATH_OVERLAP' });
      await assertError(() => files.syncTo('../alias/new'), { code: 'ERR_FS_PATH_OVERLAP' });
      const sourceChanged = await files.planChanges(dest);
      await files.write('source', api);
      await assertError(() => sourceChanged.apply(), { code: 'ERR_FS_STALE_PLAN' });
      const targetChanged = await files.planChanges(dest, { prune: true });
      dest.sync.write('new', 'later');
      await assertError(() => targetChanged.apply(), { code: 'ERR_FS_STALE_PLAN' });
      const controller = new AbortController();
      const plan = await files.planChanges(dest, { signal: controller.signal });
      controller.abort();
      await assertError(() => plan.apply(), { name: 'AbortError' });
      await assertError(() => plan.apply(), { code: 'ERR_FS_STALE_PLAN' });
      assert.deepStrictEqual(dest.sync.readdir(), ['new']);
    }
  });

  it('preserves links without following them or pruning their targets', async () => {
    await using root = await createTempFs();
    root.sync.mkdir('src');
    root.sync.mkdir('dest');
    root.sync.write('victim', 'keep');
    root.sync.symlink('victim', 'src/new');
    root.sync.symlink('victim', 'dest/old');
    await root.at('src').syncTo(root.at('dest'), { prune: true });
    assert(root.sync.lstat('dest/new').isSymbolicLink());
    assert.strictEqual(root.sync.exists('dest/old'), false);
    assert.strictEqual(root.sync.read('victim'), 'keep');
  });

  it('preserves destination changes made during copying before a prune', async t => {
    await using root = await createTempFs();
    const src = root.at('src');
    const dest = root.at('dest');
    src.sync.write('new', 'body', { parents: true });
    dest.sync.write('extra', 'first', { parents: true });
    const rename = fsp.rename;
    t.mock.method(fsp, 'rename', async (...args: Parameters<typeof rename>) => {
      await rename(...args);
      dest.sync.write('extra', 'later');
    });
    await assert.rejects(src.syncTo(dest, { prune: true }), error => {
      assert(error instanceof Error && 'code' in error);
      assert.strictEqual(error.code, 'ERR_FS_SYNC_INCOMPLETE');
      assert(error.cause instanceof Error && 'code' in error.cause);
      return error.cause.code === 'ERR_FS_STALE_PLAN';
    });
    assert.strictEqual(dest.sync.read('extra'), 'later');
  });

  it('reports completed entries on failure and resumes from a fresh plan', async t => {
    await using root = await createTempFs();
    const src = root.at('src');
    const dest = root.at('dest');
    src.sync.write('a', 'one', { parents: true });
    src.sync.write('b', 'two');
    dest.sync.write('b', 'old', { parents: true });
    const rename = fsp.rename;
    const failure = new Error('publish failed');
    const mock = t.mock.method(fsp, 'rename', async (...args: Parameters<typeof rename>) => {
      if (args[1] === dest.resolve('b')) throw failure;
      await rename(...args);
    });
    await assert.rejects(src.syncTo(dest), {
      code: 'ERR_FS_SYNC_INCOMPLETE', cause: failure,
      applied: [{ type: 'create', path: 'a', entryType: 'file' }]
    });
    mock.mock.restore();
    assert.strictEqual(dest.sync.read('b'), 'old');
    assert.strictEqual(dest.sync.readdir().length, 2);
    assert.deepStrictEqual((await src.syncTo(dest)).applied.map(e => e.path), ['b']);
    assert.strictEqual(dest.sync.read('b'), 'two');
  });
});
