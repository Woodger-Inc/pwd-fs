import { strict as assert } from 'node:assert';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { describe, it } from 'node:test';
import { createMemoryFs, createTempFs } from '../index';
import { fileSystemCases } from '../test-utils';

// Exercise the public API through the same workflows on both kinds of storage.
for (const [name, create] of [
  ['node', () => createTempFs()],
  ['memory', () => createMemoryFs().tempDir()]
] as const) {
  describe('FileSystem contract (' + name + ')', () => {
    it('shares a volume across derived contexts and both interfaces', async () => {
      await using files = await create();
      const src = files.at('src');
      const dist = files.sync.at('dist');
      assert.strictEqual(src.sync.pwd, files.sync.at('src').pwd);
      assert.strictEqual(await src.exists('.'), false);
      await files.writeJson('package.json', { name: 'example' });
      await src.write('lib/index.ts', 'export {}', { parents: true });
      assert.strictEqual(src.sync.at('lib').findUp('package.json'), files.resolve('package.json'));
      dist.mkdir();
      await src.copyInto('lib/index.ts', dist);
      assert.strictEqual(dist.read('index.ts'), 'export {}');
      dist.move('index.ts', 'lib/index.ts', { parents: true });
      assert.strictEqual(await files.equals('src/lib/index.ts', 'dist/lib/index.ts'), true);
      await files.remove('dist', { recursive: true });
      assert.strictEqual(dist.statIfExists('.'), undefined);
    });

    it('publishes a complete copy exclusively and replaces only the selected name', async () => {
      await using root = await create();
      const block = 64 * 1024;
      const bytes = Buffer.concat([Buffer.alloc(block, 0xff), Buffer.alloc(block, 1), Buffer.of(42)]);
      root.sync.write('asset', bytes);
      root.sync.write('empty', '');
      for (const { files, api, assertError } of fileSystemCases(root)) {
        const out = files.at(api);
        const dest = path.join(api, 'asset');
        await files.copyTo('empty', dest, { atomic: true, parents: true });
        assert.strictEqual(await out.size('asset'), 0);
        assert.strictEqual((await out.stat('asset')).nlink, 1);
        await assertError(() => files.copyInto('asset', out, { atomic: true }), { code: 'EEXIST' });
        await out.link('asset', 'previous');
        await files.copyInto('asset', out, { atomic: true, overwrite: true });
        assert.deepStrictEqual(await out.readBuffer('asset'), bytes);
        assert.strictEqual(await out.size('previous'), 0);
        assert.strictEqual(await files.sameFile('asset', dest), false);
        assert.deepStrictEqual((await out.readdir()).sort(), ['asset', 'previous']);
      }
    });

    it('distinguishes missing paths, empty files and invalid JSON', async () => {
      await using files = await create();
      assert.strictEqual(await files.readIfExists('missing'), undefined);
      await assert.rejects(files.write('missing/file', 'x'), { code: 'ENOENT' });
      files.sync.write('empty', '');
      assert.strictEqual(await files.readIfExists('empty'), '');
      await assert.rejects(files.readJsonIfExists('empty'), SyntaxError);
      assert.throws(() => files.sync.write('empty', 'x', { flag: 'wx' }), { code: 'EEXIST' });
      await assert.rejects(files.read('empty', { signal: AbortSignal.abort() }), { name: 'AbortError' });
    });

    it('locks a resource name across contexts, async calls and synchronous calls', async () => {
      await using files = await create();
      const child = files.at('state');
      const entered = Promise.withResolvers<void>();
      const finish = Promise.withResolvers<void>();
      const owner = files.withLock('state/count', async () => {
        await child.write('count', '1', { atomic: true });
        entered.resolve();
        await finish.promise;
        return 1;
      }, { parents: true });
      const busy = {
        code: 'ERR_FS_LOCK_BUSY', path: child.resolve('count'), lockPath: child.resolve('count.lock')
      };
      const fail = () => assert.fail('Unexpected concurrent owner');
      try {
        await Promise.race([entered.promise, owner]);
        assert.throws(() => child.sync.withLock('./count', fail), busy);
        await assert.rejects(files.withLock(child.resolve('count'), fail, { timeout: 0 }), busy);
        assert.strictEqual(child.sync.withLock('other', () => 2), 2);
      }
      finally {
        finish.resolve();
        assert.strictEqual(await owner, 1);
      }
      assert.deepStrictEqual(child.sync.readdir(), ['count']);
    });

    it('preserves a replacement lock directory even if the adapter reuses an inode', async () => {
      await using files = await create();
      const replace = () => {
        files.sync.remove('data.lock', { recursive: true });
        files.sync.mkdir('data.lock');
      };
      const lost = { code: 'ERR_FS_LOCK_LOST', path: files.resolve('data') };
      await assert.rejects(files.withLock('data', replace), lost);
      assert.deepStrictEqual(files.sync.readdir('data.lock'), []);
      files.sync.remove('data.lock');
      assert.throws(() => files.sync.withLock('data', replace), lost);
      assert.deepStrictEqual(files.sync.readdir('data.lock'), []);
    });

    it('touches without truncation and appends chunks or single buffers', async () => {
      await using root = await create();
      for (const { api, files, assertError } of fileSystemCases(root)) {
        const log = path.join(api, 'log');
        await assertError(() => files.touch(log), { code: 'ENOENT' });
        await files.touch(log, { parents: true, mode: 0o600 });
        assert.deepStrictEqual(await files.readBufferIfExists(log), Buffer.alloc(0));
        await files.append(log, Buffer.from([0xff]));
        await root.append(log, ['ø', new Uint8Array([2])]);
        await files.utimes(log, 100, 100);
        await files.touch(log);
        assert.ok((await files.stat(log)).mtimeMs > 100000);
        assert.strictEqual(await files.size(log), 4);
        assert.deepStrictEqual(await files.readBufferIfExists(log), Buffer.from([255, 195, 184, 2]));
      }
    });

    it('truncates an existing file to zero when length is omitted', async () => {
      await using files = await create();
      files.sync.write('log', 'data');
      await files.truncate('log', 2);
      assert.strictEqual(files.sync.read('log'), 'da');
      await files.truncate('log');
      assert.strictEqual(files.sync.size('log'), 0);
    });

    it('reads byte ranges up to EOF and preserves errors on optional reads', async () => {
      await using root = await create();
      root.sync.write('file', 'aπbc');
      for (const { files, assertError } of fileSystemCases(root)) {
        const slice = (length: number, offset = 0) => files.readRange('file', { length, offset });
        assert.deepStrictEqual(await files.readRange('file', { length: 1 }), Buffer.from('a'));
        assert.deepStrictEqual(await slice(2, 1), Buffer.from('π'));
        assert.deepStrictEqual(await slice(8, 3), Buffer.from('bc'));
        assert.deepStrictEqual(await slice(1000000, 4), Buffer.from('c'));
        assert.deepStrictEqual(await slice(2, 99), Buffer.alloc(0));
        assert.deepStrictEqual(await slice(0), Buffer.alloc(0));
        await assertError(() => slice(-1), { name: 'RangeError' });
        await assertError(() => slice(1, 0.5), { name: 'RangeError' });
        await assertError(() => slice(1, Number.MAX_SAFE_INTEGER), { name: 'RangeError' });
        assert.strictEqual(await files.readBufferIfExists('missing'), undefined);
        const signal = AbortSignal.abort();
        await assertError(() => files.readRange('file', { length: 1, signal }), { name: 'AbortError' });
        await assertError(() => files.readBufferIfExists('missing', { signal }), { name: 'AbortError' });
      }
    });

    it('distinguishes file identity, equal contents and dangling links', async () => {
      await using root = await create();
      for (const { api, files, assertError } of fileSystemCases(root)) {
        const src = files.at(api);
        await src.append('original', 'same', { parents: true });
        await src.write('copy', 'same');
        await src.link('original', 'hard');
        await src.symlink('original', 'alias');
        assert.strictEqual(await src.sameFile('original', 'copy'), false);
        assert.strictEqual(await src.sameFile('alias', 'hard'), true);
        assert.strictEqual(await src.isSymlink('hard'), false);
        if (process.platform !== 'win32') {
          await src.utimes('original', 200, 200);
          await src.lutimes('alias', 100, 100);
          assert.strictEqual((await src.lstat('alias')).mtimeMs, 100000);
          assert.strictEqual((await src.stat('alias')).mtimeMs, 200000);
        }
        await src.remove('original');
        assert.strictEqual(await src.sameFile('alias', 'hard'), false);
        assert.strictEqual(await src.isSymlink('alias'), true);
        assert.strictEqual(await src.isSymlink('original'), false);
        assert.strictEqual((await src.lstatIfExists('alias'))?.isSymbolicLink(), true);
        assert.strictEqual(await src.lstatIfExists('original'), undefined);
        await src.lchown('alias');
        await assertError(() => src.lchown('missing'), { code: 'ENOENT' });
      }
    });

    it('counts distinct files and reports the first included name of each duplicate', async () => {
      await using root = await create();
      const assets = root.sync.at('assets');
      assets.write('sub/copy', 'π', { parents: true });
      assets.write('z', 'π');
      assets.link('z', 'a');
      assets.link('z', '0.tmp');
      assets.write('b', 'π');
      assets.write('different', 'xx');
      assets.write('cache/ignored', 'π', { parents: true });
      assets.write('empty2', '');
      assets.write('empty1', '');
      assets.symlink('a', 'alias');
      root.sync.write('outside/data', 'outside', { parents: true });
      root.sync.symlink('outside', 'assets/linked-dir');

      const options = { exclude: ['cache', '*.tmp'], concurrency: 2 };
      for (const { files } of fileSystemCases(root)) {
        assert.strictEqual(await files.directorySize('assets', options), 8);
        assert.deepStrictEqual(await files.findDuplicates(files.resolve('assets'), options), [
          { size: 2, paths: ['a', 'b', 'sub/copy'].map(file => path.join('assets', file)) },
          { size: 0, paths: [path.join('assets', 'empty1'), path.join('assets', 'empty2')] }
        ]);

        const child = files.at('assets');
        assert.strictEqual(await child.directorySize(), 10);
        assert.deepStrictEqual(await child.findDuplicates('.', { ...options, minSize: 2 }), [
          { size: 2, paths: ['a', 'b', path.join('sub', 'copy')] }
        ]);
      }
    });

    it('previews and applies compatible hard links once, leaving existing aliases independent', async () => {
      await using root = await create();
      for (const { api, files, assertError } of fileSystemCases(root)) {
        const dir = root.sync.at(api);
        for (const name of ['z', 'nested/copy', 'a', '0-existing', 'cache/extra']) {
          dir.write(name, 'π', { parents: true });
        }
        dir.link('0-existing', '../outside-' + api);
        dir.symlink('a', '0-link');
        dir.write('small1', 'a');
        dir.write('small2', 'a');
        const options = { strategy: 'hardlink', minSize: 2, concurrency: 2, exclude: ['cache'] } as const;
        const plan = await files.planDeduplication(files.resolve(api), options);
        const source = path.join(api, 'a');
        assert.deepStrictEqual(plan.changes, [
          { source, destination: path.join(api, 'nested', 'copy'), size: 2 },
          { source, destination: path.join(api, 'z'), size: 2 }
        ]);
        assert.strictEqual(plan.reclaimableBytes, 4);
        assert(Object.isFrozen(plan) && Object.isFrozen(plan.changes) && Object.isFrozen(plan.changes[0]));
        assert.strictEqual(dir.stat('a').nlink, 1);
        const before = dir.directorySize();
        assert.deepStrictEqual((await plan.apply()).applied, plan.changes);
        assert.strictEqual(dir.directorySize(), before - plan.reclaimableBytes);
        assert.strictEqual(dir.sameFile('a', 'nested/copy'), true);
        assert.strictEqual(dir.sameFile('a', 'z'), true);
        assert.strictEqual(dir.sameFile('a', '0-existing'), false);
        assert.strictEqual(dir.sameFile('a', 'cache/extra'), false);
        assert.strictEqual(dir.isSymlink('0-link'), true);
        assert.strictEqual(dir.stat('a').nlink, 3);
        await assertError(() => plan.apply(), { code: 'ERR_FS_STALE_PLAN' });

        const again = await files.at(api).planDeduplication('.', options);
        assert.strictEqual(again.reclaimableBytes, 0);
        assert.deepStrictEqual(await again.apply(), { applied: [] });
        dir.append('z', '!');
        assert.strictEqual(dir.read('a'), 'π!');
        assert.strictEqual(dir.read('0-existing'), 'π');
      }
    });

    it('opens a directory relative to the context for incremental reads', async () => {
      await using root = await create();
      root.sync.write('sub/data', '', { parents: true });
      const names = [];
      for await (const entry of await root.at('sub').opendir()) names.push(entry.name);
      assert.deepStrictEqual(names, ['data']);
      using dir = root.sync.opendir('sub', { bufferSize: 1 });
      assert.strictEqual(dir.readSync()?.name, 'data');
      assert.strictEqual(dir.readSync(), null);
    });

    it('compares watched files across atomic replacement and closes on early exit', async () => {
      await using files = await create();
      const file = path.join('src', 'nested', 'data');
      files.sync.write(file, 'old', { parents: true });
      const watcher = files.watchChanges('src', {
        recursive: true, hash: true, debounce: 10, rescanInterval: 50, signal: AbortSignal.timeout(3000)
      });
      try {
        await watcher.ready();
        files.sync.write(file, 'new', { atomic: true });
        let observed: string | undefined;
        for await (const changes of watcher) {
          assert.deepStrictEqual(changes, [{ type: 'modified', path: file }]);
          observed = files.sync.read(changes[0]!.path);
          break;
        }
        assert.strictEqual(observed, 'new');
        assert((await watcher.next()).done);
      }
      finally {
        await watcher.return();
      }
    });

    it('publishes JSON Lines once and compares subsequent output in blocks', async () => {
      await using root = await create();
      for (const { files, api, assertError } of fileSystemCases(root)) {
        const path = api + '/events.jsonl';
        const records = [{ id: 1 }, 'a\nb', false, null, [1, 2]];
        const create = { atomic: true, flag: 'wx', parents: true } as const;
        assert.strictEqual(await files.writeJsonLines(path, records, create), 'written');
        await assertError(() => files.writeJsonLines(path, [], create), { code: 'EEXIST' });
        const options = { atomic: true, ifChanged: true };
        const inode = (await files.stat(path)).ino;
        assert.strictEqual(await files.writeJsonLines(path, records, options), 'unchanged');
        assert.strictEqual((await files.stat(path)).ino, inode);
        assert.deepStrictEqual(await Array.fromAsync(files.readJsonLines(path)), records);
        assert.strictEqual(await files.writeJsonLines(path, [], options), 'written');
        assert.deepStrictEqual(await Array.fromAsync(files.readJsonLines(path)), []);
        assert.deepStrictEqual(await files.readdir(api), ['events.jsonl']);
      }
    });

    it('separates appended JSON values even after a missing final LF', async () => {
      await using root = await create();
      for (const { files, api } of fileSystemCases(root)) {
        const name = api + '/events.jsonl';
        await files.appendJsonLines(name, [true], { parents: true });
        await files.appendJsonLines(name, [null, 42]);
        await files.append(name, '"π"');
        await files.appendJsonLines(name, []);
        assert.strictEqual(await files.read(name), 'true\nnull\n42\n"π"');
        await files.appendJsonLines(name, [{ id: 1 }]);
        assert.strictEqual(await files.read(name), 'true\nnull\n42\n"π"\n{"id":1}\n');
      }
    });

    it('reads UTF-8 suffixes across block boundaries, blank lines and a final fragment', async () => {
      await using root = await create();
      const files = root.at('logs');
      const long = 'x'.repeat(65535) + '🌍';
      await files.write('log', 'ignored\n' + long + '\r\n\nlast', { parents: true });
      assert.deepStrictEqual(await Array.fromAsync(files.tail('log', { lines: 3 })), [long, '', 'last']);
      await files.append('log', '\n');
      assert.deepStrictEqual(await Array.fromAsync(files.tail('log', { lines: 2 })), ['', 'last']);
      assert.deepStrictEqual(await Array.fromAsync(files.tail('log', { lines: 0 })), []);
      await files.truncate('log');
      assert.deepStrictEqual(await Array.fromAsync(files.tail('log')), []);
    });

    it('follows complete records across appends, rotation, truncation and replacement', async () => {
      await using files = await create();
      await files.write('log', 'ignored\nready\npartial');
      const options = { lines: 1, follow: true, signal: AbortSignal.timeout(5000) };
      const lines = files.tail('log', options);
      try {
        assert.strictEqual((await lines.next()).value, 'ready');
        files.sync.append('log', ' end\norphan');
        files.sync.rename('log', 'archive');
        files.sync.write('log', 'new\n');
        assert.strictEqual((await lines.next()).value, 'partial end');
        assert.strictEqual((await lines.next()).value, 'new');
        await files.truncate('log');
        await files.append('log', 'rewritten\n');
        assert.strictEqual((await lines.next()).value, 'rewritten');
        if (name === 'node' && process.platform === 'win32') {
          // Rotate the open log so the atomic write still replaces an existing, closed file.
          files.sync.rename('log', 'archive-2');
          files.sync.touch('log');
        }
        await files.write('log', 'published\n', { atomic: true });
        assert.strictEqual((await lines.next()).value, 'published');
        files.sync.remove('log');
        files.sync.write('log', 'recreated\n');
        assert.strictEqual((await lines.next()).value, 'recreated');
      }
      finally {
        await lines.return?.();
      }
    });

    it('waits for JSON line endings and resets the decoder on rotation', async () => {
      await using files = await create();
      await files.write('events', 'skipped\n1\n2');
      const options = { lines: 1, follow: true, signal: AbortSignal.timeout(5000) };
      const events: AsyncIterableIterator<string> = files.tailJsonLines('events', async (value, info) => {
        assert.strictEqual(info.path, files.resolve('events'));
        assert.strictEqual(typeof value, 'number');
        return String(info.lineNumber) + '=' + info.line;
      }, options);
      try {
        assert.strictEqual((await events.next()).value, '1=1');
        await files.append('events', '3\r\n{');
        assert.strictEqual((await events.next()).value, '2=23');
        await files.rename('events', 'old');
        await files.writeJsonLines('events', [4, 5]);
        assert.strictEqual((await events.next()).value, '1=4');
        assert.strictEqual((await events.next()).value, '2=5');
      }
      finally {
        await events.return?.();
      }
    });

    it('streams bytes across block boundaries and preserves identical atomic targets', async () => {
      await using files = await create();
      const bytes = Buffer.alloc(65537, 0x61);
      async function* chunks() {
        yield bytes;
        yield '\r\n';
        yield new Uint8Array([0x62]);
      }
      const settings = { atomic: true, ifChanged: true };
      assert.strictEqual(await files.write('data', chunks(), settings), 'written');
      assert.strictEqual(await files.write('data', chunks(), settings), 'unchanged');
      assert.deepStrictEqual(await Array.fromAsync(files.readLines('data')), [bytes.toString(), 'b']);
      files.sync.copyTo('data', 'copy');
      assert.strictEqual(await files.hash('copy'), files.sync.hash('data'));
      await pipeline(
        files.createReadStream('copy', { start: bytes.length + 2 }),
        files.createWriteStream('last')
      );
      assert.strictEqual((await files.openBlob('last')).size, 1);
      assert.strictEqual(files.sync.read('last'), 'b');
    });

    it('publishes a closed file exclusively and never replaces a competing writer', async () => {
      await using files = await create();
      const options = { atomic: true, flag: 'wx', parents: true };
      async function* competing() {
        yield 'partial';
        assert.strictEqual(files.sync.exists('out/file'), false);
        assert.strictEqual(files.sync.write('out/file', 'winner', options), 'written');
        yield ' end';
      }
      await assert.rejects(files.write('out/file', competing(), options), { code: 'EEXIST' });
      assert.strictEqual(files.sync.read('out/file'), 'winner');
      assert.throws(() => files.sync.write('out/file', 'again', options), { code: 'EEXIST' });
      await assert.rejects(files.write('out/file', competing(), options), { code: 'EEXIST' });
      assert.deepStrictEqual(await files.readdir('out'), ['file']);
    });

    it('discards failed exclusive streams and permits a fresh attempt', async () => {
      await using files = await create();
      const options = { atomic: true, flag: 'wx' };
      const failure = new Error('incomplete stream');
      function* broken() {
        yield 'partial';
        throw failure;
      }
      await assert.rejects(files.write('file', broken(), options), failure);
      assert.deepStrictEqual(files.sync.readdir(), []);
      assert.strictEqual(await files.write('file', ['a', 'b'], options), 'written');
      assert.strictEqual(files.sync.read('file'), 'ab');
      assert.deepStrictEqual(await files.readdir(), ['file']);
    });

    it('discards a partial atomic replacement on cancellation', async () => {
      await using files = await create();
      const controller = new AbortController();
      async function* chunks() {
        yield 'first';
        controller.abort();
        yield 'second';
      }
      files.sync.write('target', 'old');
      await assert.rejects(files.write('target', chunks(), {
        atomic: true, signal: controller.signal
      }), { name: 'AbortError' });
      assert.deepStrictEqual(await files.readdir(), ['target']);
      assert.strictEqual(files.sync.read('target'), 'old');
    });

    it('preserves links during traversal, copying and removal', async () => {
      await using files = await create();
      files.sync.mkdir('src/lib', { umask: 0o027 });
      if (process.platform !== 'win32') {
        assert.strictEqual((await files.stat('src')).mode & 0o777, 0o750);
      }
      await files.write('src/lib/page.ts', 'contents');
      await files.symlink('src/lib/page.ts', 'src/page');
      await files.copyTo('src', 'copy');
      assert.strictEqual(files.sync.lstat('copy/page').isSymbolicLink(), true);
      // Windows can preserve a short name in realpathSync and expand it in realpath.
      assert.strictEqual(await files.realpath('copy/page'), await files.realpath('src/lib/page.ts'));
      const entries = await Array.fromAsync(files.walk('copy'));
      assert.strictEqual(entries.find(entry => entry.name === 'page')?.type, 'symlink');
      assert.deepStrictEqual(files.sync.at('copy').glob('**/*.ts'), [path.join('lib', 'page.ts')]);
      const matches = await Array.fromAsync(files.glob('src/**/*.ts', { type: 'file' }));
      assert.deepStrictEqual(matches, [path.join('src', 'lib', 'page.ts')]);
      files.sync.emptyDir('copy');
      assert.strictEqual(await files.read('src/lib/page.ts'), 'contents');
    });

    it('applies a preview on the original volume and verifies its contents', async () => {
      await using files = await create();
      const source = files.at('src');
      const dest = files.at('dist');
      await source.write('a.txt', 'v1', { parents: true });
      const expected = source.sync.manifest();
      const plan = await source.planChanges(dest);
      assert.strictEqual(dest.sync.exists('.'), false);
      assert.deepStrictEqual((await plan.apply()).applied, plan.changes);
      assert.strictEqual((await dest.verify(expected)).valid, true);
      source.sync.update('a.txt', text => text + '!');
      source.sync.syncTo(dest.sync);
      assert.strictEqual(dest.sync.read('a.txt'), 'v1!');
      assert.deepStrictEqual((await source.syncTo(dest)).applied, []);
    });

    it('closes and removes temporary entries on their owning volume', async () => {
      await using files = await create();
      {
        await using dir = await files.tempDir('async-');
        using syncDir = files.sync.tempDir('sync-');
        {
          await using file = await dir.tempFile();
          await file.write(['first', ' second']);
          await file.write(' third');
          assert.strictEqual(files.sync.read(file.path), 'first second third');
          using syncFile = syncDir.tempFile();
          syncFile.write('sync');
          assert.strictEqual(await files.read(syncFile.path), 'sync');
        }
        assert.deepStrictEqual(dir.sync.readdir(), []);
        assert.deepStrictEqual(syncDir.readdir(), []);
      }
      assert.deepStrictEqual(files.sync.readdir(), []);
    });
  });
}
