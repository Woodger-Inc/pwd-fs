import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { describe, it, type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { createFs, createMemoryFs, createTempFs } from '../index';
import { fileSystemCases } from '../test-utils';

const restricted = { restricted: true };
const outside = { code: 'ERR_FS_OUTSIDE_ROOT' };

for (const storage of ['disk', 'memory']) {
  async function fixture(t: TestContext) {
    if (storage === 'memory') return createMemoryFs({}, { root: 'project', ...restricted });
    const dir = await createTempFs();
    t.after(() => dir[Symbol.asyncDispose]());
    return createFs(pathToFileURL(dir.resolve('project')), restricted);
  }

  describe('Restricted contexts (' + storage + ')', () => {
    it('closes a Readable without pulling data when the destination leaves the root', async t => {
      const project = await fixture(t);
      for (const method of ['write', 'append', 'writeJsonLines', 'appendJsonLines'] as const) {
        const source = new Readable({ read() { assert.fail('Unexpected read'); } });
        try {
          await assert.rejects(project[method]('../output', source), outside);
          assert(source.destroyed, method);
        }
        finally {
          source.destroy();
        }
      }
    });

    it('keeps the original boundary across derived contexts and disposable directories', async t => {
      const project = await fixture(t);
      const src = project.at('src');
      assert.strictEqual(src.root, project.pwd);
      assert.strictEqual(src.sync.root, project.pwd);
      assert.strictEqual(project.sync.at('src').root, project.pwd);
      assert.strictEqual(src.resolve('..'), project.pwd);
      assert.throws(() => src.at('../..'), outside);
      assert.throws(() => src.sync.resolve('../../project-other'), {
        ...outside, root: project.pwd, path: project.pwd + '-other'
      });

      await src.write('entry', 'data', { parents: true, atomic: true });
      await project.write('package.json', '{}');
      await using temp = await src.tempDir();
      using syncTemp = src.sync.tempDir();
      assert.strictEqual(temp.root, project.pwd);
      assert.strictEqual(syncTemp.root, project.pwd);
      assert.strictEqual(temp.sync.read('../../package.json'), '{}');
      assert.throws(() => syncTemp.at('../../..'), outside);

      for (const { api, files, assertError } of fileSystemCases(src)) {
        const dest = files.at('../' + api);
        await dest.mkdir();
        await files.copyInto('entry', dest);
        assert.strictEqual(await files.read(dest.resolve('entry')), 'data');
        assert.strictEqual(await files.read('../package.json'), '{}');
        assert.strictEqual(await files.findUp('package.json'), project.resolve('package.json'));
        await assertError(() => files.findUp('entry', { stopAt: '../..' }), outside);
        await assertError(() => files.readIfExists('../../missing'), outside);
        await assertError(() => files.remove('../../missing', { force: true }), outside);
        await assertError(() => files.symlink('../../other', 'link'), outside);
        await assertError(() => files.symlink('entry', '../../link'), outside);
      }
    });

    it('checks both endpoints before recording, copying, moving or synchronizing', async t => {
      const project = await fixture(t);
      await project.write('src/file', 'source', { parents: true });
      for (const { files, api, assertError } of fileSystemCases(project.at('src'))) {
        const dest = '../' + api;
        const plan = await files.batch(batch => {
          batch.mkdir(dest);
          batch.copyInto('file', files.at(dest));
        });
        await plan.apply();
        await files.syncTo(dest + '-mirror');
        assert.strictEqual(await files.read(dest + '-mirror/file'), 'source');
        await assertError(() => files.copyTo('../../file', 'target'), outside);
        await assertError(() => files.move('file', '../../target', { parents: true }), outside);
        await assertError(() => files.rename('../../file', 'target'), outside);
        await assertError(() => files.link('file', '../../link'), outside);
        await assertError(() => files.planChanges('../../other'), outside);
        await assertError(() => files.syncTo('../../other', { prune: true }), outside);
        await assertError(() => files.batch(batch => {
          batch.write('first', 'unpublished');
          batch.copyInto('file', '../../other');
        }), outside);
        await assertError(() => files.copyInto('file', createMemoryFs()), { code: 'EXDEV' });
        assert.deepStrictEqual(await files.readdir(), ['file']);
      }
    });

    it('applies glob exclusions to children even when pwd has the excluded name', async t => {
      const project = await fixture(t);
      await project.write('a.ts', '', { parents: true });
      await project.write('project/child.ts', '', { parents: true });
      const options = { exclude: ['project'] };
      assert.deepStrictEqual(await Array.fromAsync(project.glob('**/*.ts', options)), ['a.ts']);
      assert.deepStrictEqual(project.sync.glob('**/*.ts', options), ['a.ts']);
      assert.deepStrictEqual(project.sync.glob('project/*.ts', options), []);
    });

    it('checks glob prefixes and searches siblings without following wildcard links', async t => {
      const project = await fixture(t);
      await project.write('src/lib/a.ts', 'file', { parents: true });
      await project.write('src/lib/a.test.ts', 'test');
      await project.write('src/.hidden.ts', '');
      await project.mkdir('dist');
      await project.symlink('src/lib', 'src/alias');
      const src = project.at('src');
      const pattern = ['**/*.ts', 'lib/a.ts', project.resolve('dist/*')];
      const exclude = ['**/*.test.ts'];
      const expected = [path.join('lib', 'a.ts')];
      assert.deepStrictEqual(await Array.fromAsync(src.glob(pattern, { exclude, type: 'file' })), expected);
      assert.deepStrictEqual(src.sync.glob(pattern, { exclude, type: 'file' }), expected);
      assert.deepStrictEqual(src.sync.glob('alias/*.ts', { exclude }), [path.join('alias', 'a.ts')]);
      const dist = project.at('dist');
      assert.deepStrictEqual(await Array.fromAsync(dist.glob('../src/lib/a.ts')), [
        path.join('..', 'src', 'lib', 'a.ts')
      ]);
      await assert.rejects(src.glob(['*.ts', '../../missing/*']).next(), outside);
      assert.throws(() => src.sync.glob('../../*'), outside);
      await assert.rejects(src.walk('../..').next(), outside);
      assert.throws(() => src.sync.walk('../..').next(), outside);
    });
  });
}

describe('Restricted disk paths', () => {
  it('keeps unrestricted defaults and shares disk identity and update ordering', async () => {
    await using base = await createTempFs();
    await base.write('marker', 'outside');
    await base.write('project/src/file', 'before', { parents: true });
    const open = createFs(base.resolve('project'), { restricted: false });
    assert.strictEqual(open.root, undefined);
    assert.strictEqual(await open.read('../marker'), 'outside');
    const project = createFs(open.pwd, restricted);
    assert.strictEqual(await project.at('src').findUp('marker'), undefined);
    await project.copyInto('src/file', open.sync);
    await assert.rejects(project.copyInto('file', base), outside);
    await assert.rejects(project.at('src').syncTo(base), outside);
    await project.update('file', value => {
      assert.throws(() => open.sync.update('file', () => 'lost'), { code: 'ERR_FS_UPDATE_BUSY' });
      return value + '!';
    });
    assert.strictEqual(open.sync.read('file'), 'before!');
    await using temp = await createTempFs(undefined, restricted);
    assert.strictEqual(temp.root, temp.pwd);
    assert.throws(() => temp.resolve('..'), outside);
  });

  it('blocks external targets, including generated paths, but permits link inspection and removal', async () => {
    await using base = await createTempFs();
    await base.write('outside/secret', 'original', { parents: true });
    await base.write('project/src/input', 'data', { parents: true });
    await base.symlink('outside', 'project/src/escape');
    await base.symlink('outside/secret', 'project/link');
    const project = createFs(base.resolve('project'), restricted);
    const escape = 'src/escape';
    const file = escape + '/secret';
    const src = project.at('src');
    for (const { files, api, assertError } of fileSystemCases(project)) {
      assert((await files.lstat('link')).isSymbolicLink());
      assert(await files.readlink('link'));
      await assertError(() => files.read('link'), outside);
      await assertError(() => files.symlink(file, 'another'), outside);
      await assertError(() => files.exists(file), outside);
      await assertError(() => files.lstat(file), outside);
      await assertError(() => files.realpath(escape), outside);
      await assertError(() => files.write(file, 'lost', { atomic: true }), outside);
      await assertError(() => files.write(escape + '/new/file', 'lost', { parents: true }), outside);
      await assertError(() => files.copyTo('src/input', file, { overwrite: true }), outside);
      await assertError(() => files.rename('src/input', file), outside);
      await assertError(() => files.move(file, 'moved'), outside);
      await files.write(api + '/original', 'keep', { parents: true });
      await assertError(() => files.at(api).planChanges('../' + escape + '/out'), outside);
      await assertError(() => files.copyTo('src', api, { overwrite: true, symlinks: 'follow' }), outside);
      assert.strictEqual(await files.read(api + '/original'), 'keep');
    }
    await assert.rejects(project.open(file, 'r'), outside);
    await assert.rejects(project.openBlob('link'), outside);
    assert.throws(() => project.createReadStream(file), outside);
    assert.throws(() => project.createWriteStream('link'), outside);
    await assert.rejects(project.watch(escape).next(), outside);
    await assert.rejects(project.watch('.', {
      recursive: true, signal: AbortSignal.timeout(5000)
    }).next(), outside);
    await assert.rejects(Array.fromAsync(src.walk('.', { symlinks: 'follow' })), outside);
    assert.deepStrictEqual(await Array.fromAsync(src.glob('**/secret')), []);
    await assert.rejects(src.glob('escape/*').next(), outside);
    assert.throws(() => src.sync.glob('escape/*'), outside);
    await project.remove('link');
    project.sync.remove(escape);
    assert.strictEqual(await base.read('outside/secret'), 'original');
    assert.deepStrictEqual(base.sync.readdir('outside'), ['secret']);
  });

  it('rechecks a directory alias before applying a deferred synchronization', async () => {
    await using base = await createTempFs();
    await base.write('project/src/file', 'data', { parents: true });
    await base.mkdir('outside');
    const project = createFs(base.resolve('project'), restricted);
    const plan = await project.at('src').planChanges('../dist');
    await base.symlink('outside', 'project/dist');
    await assert.rejects(plan.apply(), outside);
    assert.deepStrictEqual(await base.readdir('outside'), []);
    const alias = createFs(base.resolve('project/dist'), restricted);
    await assert.rejects(alias.write('unexpected', 'data'), outside);
  });

  it('rechecks parents before removing a disposable directory', async () => {
    await using base = await createTempFs();
    await base.mkdir('project/work');
    const work = createFs(base.resolve('project'), restricted).at('work');
    const temp = await work.tempDir();
    const sync = work.sync.tempDir();
    await base.rename('project/work', 'outside');
    await base.symlink('outside', 'project/work');
    await assert.rejects(async () => temp[Symbol.asyncDispose](), outside);
    assert.throws(() => sync[Symbol.dispose](), outside);
    assert.strictEqual((await base.readdir('outside')).length, 2);
  });

  it('creates a missing root without creating ancestors or opening them for a flush', async () => {
    await using base = await createTempFs();
    const project = createFs(base.resolve('parent/project'), restricted);
    await assert.rejects(project.mkdir('nested'), { code: 'ENOENT' });
    assert.strictEqual(await base.exists('parent'), false);
    await base.mkdir('parent');
    if (process.platform !== 'win32') {
      await assert.rejects(project.write('data', 'value', { durable: true, parents: true }), { code: 'ENOENT' });
      assert.strictEqual(await base.exists('parent/project'), false);
    }
    await project.mkdir();
    assert.strictEqual(await project.isDirectory('.'), true);
  });

  it('uses the lexical root for publication when a directory above it has an alias', async () => {
    await using base = await createTempFs();
    await base.mkdir('work/project');
    await base.symlink('work', 'alias');
    const project = createFs(base.resolve('alias/project'), restricted);
    for (const { files, api } of fileSystemCases(project)) {
      const dir = files.at(api);
      await dir.mkdir();
      await dir.write('a', 'contents', { durable: true });
      await dir.write('b', 'contents', { durable: true });
      const plan = await dir.planDeduplication('.', { strategy: 'hardlink' });
      await plan.apply();
      assert.strictEqual(await dir.sameFile('a', 'b'), true);
    }
  });

  it('checks dangling and nested relative link targets before file creation', {
    skip: process.platform === 'win32'
  }, async () => {
    await using base = await createTempFs();
    await base.mkdir('project/deep');
    const project = createFs(base.resolve('project'), restricted);
    fs.symlinkSync('../new', project.resolve('dangling'));
    fs.symlinkSync('dangling', project.resolve('chain'));
    fs.symlinkSync('..', project.resolve('deep/parent'));
    fs.symlinkSync('deep/parent/../new', project.resolve('nested'));
    fs.symlinkSync('loop', project.resolve('loop'));
    for (const { files, assertError } of fileSystemCases(project)) {
      await assertError(() => files.write('chain', 'data'), outside);
      await assertError(() => files.write('nested', 'data'), outside);
      await assertError(() => files.stat('loop'), { code: 'ELOOP' });
    }
    assert.strictEqual(await base.exists('new'), false);
    await project.write('deep/parent/allowed', 'data');
    assert.strictEqual(await project.read('allowed'), 'data');
  });
});

it('checks memory seed paths against the selected directory', () => {
  const options = { root: 'project', ...restricted };
  assert.throws(() => createMemoryFs({ '../other': 'bad' }, options), outside);
  const files = createMemoryFs({ 'src/a': 'data' }, options);
  assert.strictEqual(files.sync.read('src/a'), 'data');
  assert.strictEqual(files.pwd, path.resolve(path.sep, 'project'));
});

it('treats glob characters in the absolute root as literal path components', async () => {
  const files = createMemoryFs({ 'a.txt': 'contents' }, { root: '[workspace]/app', ...restricted });
  const pattern = files.resolve('*.txt');
  assert.deepStrictEqual(files.sync.glob(pattern), ['a.txt']);
  assert.deepStrictEqual(await Array.fromAsync(files.glob(pattern)), ['a.txt']);
});
