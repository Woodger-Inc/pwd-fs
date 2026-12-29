import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createFs, type WriteChunk, type WriteData, type WriteResult } from '../index';
import { createTmpDir, fileSystemCases, removeFixtureTree } from '../test-utils';

const pfs = createFs();

const itUnix = process.platform === 'win32' ? it.skip : it;

describe('FileSystem', () => {
  describe('#write', () => {
    let tmpDir = '';

    beforeEach(() => {
      tmpDir = createTmpDir();
    });

    afterEach(() => {
      removeFixtureTree(tmpDir);
    });

    for (const { api, files, assertError } of fileSystemCases(pfs)) {
      it(`writes content to a new file (${api})`, async () => {
        const payload = 'fixture payload';
        const file = path.join(tmpDir, 'fixture-path.txt');

        await files.write(file, payload);

        assert.strictEqual(fs.readFileSync(file, 'utf8'), payload);
      });

      it(`reports EISDIR when the target is a directory (${api})`, async () => {
        await assertError(() => files.write(tmpDir, 'fixture payload'), { code: 'EISDIR' });
      });

      it(`reports EBADF for a read-only file descriptor (${api})`, async () => {
        const file = path.join(tmpDir, 'tings.txt');
        fs.writeFileSync(file, 'fixture content');

        await assertError(() => files.write(file, 'new', { flag: 'r' }), { code: 'EBADF' });
        assert.strictEqual(fs.readFileSync(file, 'utf8'), 'fixture content');
      });
    }

    it('replaces content when the file already exists', async () => {
      const payload = 'fixture payload';
      fs.writeFileSync(path.join(tmpDir, 'tings.txt'), 'fixture content');

      await pfs.write(path.join(tmpDir, 'tings.txt'), payload);
      const content = fs.readFileSync(path.join(tmpDir, 'tings.txt'), 'utf8');

      assert.strictEqual(content, payload);
    });

    itUnix('applies mode to the created file synchronously', () => {
      const resourceName = 'fixture-path';
      const filePath = path.join(tmpDir, `${resourceName}.txt`);

      pfs.sync.write(filePath, 'x', { mode: 0o644 });

      const mode = fs.statSync(filePath).mode & 0o777;

      const reference = path.join(tmpDir, 'reference');
      fs.writeFileSync(reference, 'x', { mode: 0o644 });

      assert.strictEqual(mode, fs.statSync(reference).mode & 0o777);
    });

    itUnix('preserves the existing mode even when a creation mode is supplied', async () => {
      const files = pfs.at(tmpDir);

      await files.write('private', 'old', { mode: 0o600 });
      await files.write('private', 'new', { mode: 0o666 });

      assert.strictEqual(files.sync.stat('private').mode & 0o777, 0o600);

      files.sync.write('private', '!', { flag: 'a' });

      assert.strictEqual((await files.stat('private')).mode & 0o777, 0o600);
    });

    it('replaces the named entry without modifying another hard link', async () => {
      const files = pfs.at(tmpDir);

      await files.write('file', 'old', { atomic: true, mode: 0o600 });
      fs.linkSync(files.resolve('file'), files.resolve('original'));
      await files.write('file', 'new', { atomic: true });

      assert.strictEqual(await files.read('file'), 'new');
      assert.strictEqual(files.sync.read('original'), 'old');

      files.sync.write('file', Buffer.from('sync'), { atomic: true });

      assert.strictEqual(files.sync.read('file'), 'sync');
      assert.strictEqual(files.sync.readdir().length, 2);
    });

    itUnix('keeps the original permission bits on replacement', async () => {
      const files = pfs.at(tmpDir);
      files.sync.write('private', 'one', { mode: 0o600 });
      await files.write('private', 'two', { mode: 0o666, atomic: true });

      assert.strictEqual(files.sync.stat('private').mode & 0o777, 0o600);

      files.sync.write('private', 'three', { atomic: true });

      assert.strictEqual(files.sync.stat('private').mode & 0o777, 0o600);
    });

    it('rejects invalid data without replacing the target', async (t) => {
      const files = pfs.at(tmpDir);
      files.sync.write('file', 'original');
      const invalid = 123 as unknown as string;
      const open = t.mock.method(fs.promises, 'open');

      await assert.rejects(files.write('file', invalid, { atomic: true }), TypeError);
      assert.strictEqual(open.mock.callCount(), 0);
      assert.throws(() => files.sync.write('file', invalid, { atomic: true }), TypeError);
      assert.deepStrictEqual(files.sync.readdir(), ['file']);
      assert.strictEqual(files.sync.read('file'), 'original');
    });

    it('removes incomplete atomic output after a synchronous write failure', (t) => {
      const files = pfs.at(tmpDir);
      files.sync.write('file', 'original');
      const failure = new Error('write failed');
      t.mock.method(fs, 'writeFileSync', (fd: number) => {
        fs.writeSync(fd, 'partial');
        throw failure;
      }, { times: 1 });

      assert.throws(() => files.sync.write('file', 'new', { atomic: true }), e => e === failure);
      assert.deepStrictEqual(files.sync.readdir(), ['file']);
      assert.strictEqual(files.sync.read('file'), 'original');
    });

    it('removes the completed temporary file when the final rename fails', async (t) => {
      const files = pfs.at(tmpDir);
      files.sync.write('file', 'original');
      const failure = new Error('rename failed');
      t.mock.method(fs.promises, 'rename', async () => { throw failure; });
      t.mock.method(fs, 'renameSync', () => { throw failure; });

      await assert.rejects(files.write('file', ['new'], { atomic: true }), e => e === failure);
      assert.throws(() => files.sync.write('file', 'new', { atomic: true }), e => e === failure);
      assert.deepStrictEqual(files.sync.readdir(), ['file']);
      assert.strictEqual(files.sync.read('file'), 'original');
    });

    it('leaves the link and its target intact on atomic replacement failure', async () => {
      const files = pfs.at(tmpDir);
      files.sync.write('original', 'hello');
      files.sync.symlink('original', 'alias');
      const code = 'ERR_FS_ATOMIC_TARGET';

      await assert.rejects(files.write('alias', 'oops', { atomic: true }), { code });
      assert.throws(() => files.sync.write('alias', 'oops', { atomic: true }), { code });
      assert(files.sync.lstat('alias').isSymbolicLink());
      assert.strictEqual(await files.read('original'), 'hello');
      assert.strictEqual(files.sync.readdir().length, 2);
    });

    it('never falls back to replacement when hard links are unavailable', async t => {
      const files = pfs.at(tmpDir);
      const failure = Object.assign(new Error('no links'), { code: 'ENOTSUP' });
      t.mock.method(fs.promises, 'link', async () => { throw failure; });
      t.mock.method(fs, 'linkSync', () => { throw failure; });
      for (const { files: view, assertError } of fileSystemCases(files)) {
        await assertError(() => view.write('new', 'data', { atomic: true, flag: 'wx' }), {
          code: 'ENOTSUP'
        });
      }
      assert.deepStrictEqual(files.sync.readdir(), []);
    });

    for (const flag of ['a', 'r+']) {
      it(`rejects flag '${flag}' before an atomic or conditional write`, async () => {
        const files = pfs.at(tmpDir);
        files.sync.write('original', 'hello');

        for (const [file, options] of [
          ['original', { atomic: true, flag }],
          ['out/file', { parents: true, ifChanged: true, flag }]
        ] as const) {
          await assert.rejects(files.write(file, 'oops', options), TypeError);
          assert.throws(() => files.sync.write(file, 'oops', options), TypeError);
        }

        assert.strictEqual(await files.read('original'), 'hello');
        assert.strictEqual(files.sync.exists('out'), false);
      });
    }

    it('rejects exclusive conditional writes before creating parents', async () => {
      const files = pfs.at(tmpDir);
      for (const { files: view, assertError } of fileSystemCases(files)) {
        for (const atomic of [false, true]) {
          await assertError(() => view.write('out/file', 'x', {
            parents: true, atomic, flag: 'wx', ifChanged: true
          }), { name: 'TypeError' });
        }
      }
      assert.strictEqual(files.sync.exists('out'), false);
    });

    it('leaves the original file intact on cancellation of an atomic write', async () => {
      const files = pfs.at(tmpDir);
      files.sync.write('original', 'hello');
      const options = { atomic: true, signal: AbortSignal.abort() };
      const error = { name: 'AbortError' };

      await assert.rejects(files.write('original', 'oops', options), error);
      assert.throws(() => files.sync.write('original', 'oops', options), error);
      assert.strictEqual(await files.read('original'), 'hello');
      assert.deepStrictEqual(files.sync.readdir(), ['original']);
    });

    it('requires an existing parent by default', async () => {
      const files = pfs.at(tmpDir);
      const file = 'out/nested/image';
      const bytes = new Uint8Array([0, 255]);

      await assert.rejects(files.write(file, bytes), { code: 'ENOENT' });
      assert.throws(() => files.sync.write(file, bytes), { code: 'ENOENT' });
    });

    it('compares encoded bytes without replacing or touching identical files', async () => {
      const files = pfs.at(tmpDir);
      const file = 'out/nested/image';
      const options = { parents: true, ifChanged: true };
      const bytes = new Uint8Array([0, 255]);

      assert.strictEqual(await files.write(file, bytes, options), 'written');

      fs.utimesSync(files.resolve(file), 1, 1);
      const before = files.sync.stat(file);

      assert.strictEqual(
        await files.write(file, '00ff', { ...options, encoding: 'hex', atomic: true }),
        'unchanged'
      );
      assert.strictEqual(files.sync.write(file, bytes, options), 'unchanged');

      const after = files.sync.stat(file);

      assert.strictEqual(after.mtimeMs, before.mtimeMs);
      assert.strictEqual(after.ino, before.ino);
      assert.strictEqual(files.sync.write(file, 'ab', { ...options, atomic: true }), 'written');
      assert.strictEqual(await files.read(file), 'ab');
      assert.strictEqual(await files.write(file, 'ab'), 'written');
      assert.strictEqual(await files.write(file, '', options), 'written');
      assert.strictEqual(files.sync.write(file, '', options), 'unchanged');
    });

    it('checks cancellation before creating parents', async () => {
      const files = pfs.at(tmpDir);
      const options = { parents: true, ifChanged: true, signal: AbortSignal.abort() };
      const error = { name: 'AbortError' };

      await assert.rejects(files.write('out/file', 'x', options), error);
      assert.throws(() => files.sync.write('out/file', 'x', options), error);
      assert.strictEqual(files.sync.exists('out'), false);
    });

    it('creates parents for exclusive writes and rejects collisions', async () => {
      const files = pfs.at(tmpDir);
      const options = { parents: true, flag: 'wx' };

      assert.strictEqual(files.sync.write('out/file', 'x', options), 'written');
      await assert.rejects(files.write('out/file', 'x', options), { code: 'EEXIST' });
    });

    describe('iterable sources', { timeout: 5000 }, () => {
      it('writes each JSONL event before requesting the next one', async () => {
        const files = pfs.at(tmpDir);
        const file = 'recordings/events.jsonl';
        const first = '{"id":1}\n';
        const second = '{"id":2}\n';

        async function* events(): AsyncIterable<string> {
          yield first;
          assert.strictEqual(files.sync.read(file), first);
          yield second;
        }

        const result: WriteResult = await files.write(file, events(), { parents: true });
        assert.strictEqual(result, 'written');
        assert.strictEqual(files.sync.read(file), first + second);
      });

      it('encodes only strings and appends mixed chunks without separators', async () => {
        const files = pfs.at(tmpDir);
        const parts: Iterable<WriteChunk> = ['é', Uint8Array.of(0, 255), '', Buffer.from('!')];
        files.sync.write('data', 'A');

        await files.write('data', parts, { flag: 'a', encoding: 'latin1' });
        assert.deepStrictEqual(files.sync.readBuffer('data'), Buffer.from([65, 233, 0, 255, 33]));
        assert.strictEqual(await files.write('data', []), 'written');
        assert.strictEqual(files.sync.read('data'), '');
      });

      it('accepts a Node.js Readable as the source of an atomic write', async () => {
        const files = pfs.at(tmpDir);
        files.sync.write('data', 'old');
        const source: WriteData = Readable.from(['new', Buffer.from(' data')]);

        assert.strictEqual(await files.write('data', source, { atomic: true }), 'written');
        assert.strictEqual(files.sync.read('data'), 'new data');
      });

      it('rejects non-atomic comparisons and cancellation before starting the source', async () => {
        const files = pfs.at(tmpDir);
        const source: AsyncIterable<string> = {
          [Symbol.asyncIterator]() {
            return assert.fail('Unexpected iterator request');
          }
        };
        const options = { parents: true, ifChanged: true };

        await assert.rejects(files.write('out/file', source, options), /ifChanged/);
        await assert.rejects(files.write('out/file', ['a'], options), TypeError);
        await assert.rejects(files.write('out/file', source, {
          ...options, atomic: true, signal: AbortSignal.abort()
        }), { name: 'AbortError' });
        assert.strictEqual(files.sync.exists('out'), false);
      });

      it('compares encoded chunks once and leaves identical output untouched', async () => {
        const files = pfs.at(tmpDir);
        const file = 'out/data';
        const options = { parents: true, atomic: true, ifChanged: true, encoding: 'latin1' } as const;
        const block = Buffer.alloc(64 * 1024, 42);
        let starts = 0;
        const source = {
          async *[Symbol.asyncIterator]() {
            assert.strictEqual(++starts, 1);
            yield block;
            yield 'é';
          }
        };

        assert.strictEqual(await files.write(file, [block, Uint8Array.of(233)], options), 'written');
        fs.utimesSync(files.resolve(file), 1, 1);
        const before = files.sync.stat(file);

        assert.strictEqual(await files.write(file, source, options), 'unchanged');
        assert.strictEqual(starts, 1);
        const after = files.sync.stat(file);
        assert.strictEqual(after.ino, before.ino);
        assert.strictEqual(after.mtimeMs, before.mtimeMs);
        assert.deepStrictEqual(files.sync.readdir('out'), ['data']);

        const stream = Readable.from([block, Uint8Array.of(234)]);
        assert.strictEqual(await files.write(file, stream, options), 'written');
        assert.deepStrictEqual(files.sync.readBuffer(file), Buffer.concat([block, Buffer.of(234)]));
      });

      it('distinguishes a missing destination from an identical empty stream', async () => {
        const files = pfs.at(tmpDir);
        const options = { atomic: true, ifChanged: true };

        assert.strictEqual(await files.write('empty', [], options), 'written');
        assert.strictEqual(await files.write('empty', Readable.from([]), options), 'unchanged');
        assert.deepStrictEqual(files.sync.readdir(), ['empty']);
      });

      it('rejects a link introduced while producing conditional output', async () => {
        const files = pfs.at(tmpDir);
        files.sync.write('target', 'keep');
        function* source() {
          yield 'keep';
          files.sync.symlink('target', 'out');
        }

        await assert.rejects(
          files.write('out', source(), { atomic: true, ifChanged: true }),
          { code: 'ERR_FS_ATOMIC_TARGET' }
        );
        assert(files.sync.lstat('out').isSymbolicLink());
        assert.strictEqual(files.sync.read('target'), 'keep');
        assert.strictEqual(files.sync.readdir().length, 2);
      });

      it('cleans up if comparison is cancelled after the source finishes', async (t) => {
        const files = pfs.at(tmpDir);
        files.sync.write('file', 'old');
        const controller = new AbortController();
        const open = fs.promises.open;
        t.mock.method(fs.promises, 'open', async (...args: Parameters<typeof open>) => {
          const handle = await open(...args);
          if (args[0] === files.resolve('file')) controller.abort();
          return handle;
        });

        await assert.rejects(files.write('file', ['new'], {
          atomic: true, ifChanged: true, signal: controller.signal
        }), { name: 'AbortError' });
        assert.strictEqual(files.sync.read('file'), 'old');
        assert.deepStrictEqual(files.sync.readdir(), ['file']);
      });

      it('keeps synchronous writes limited to a single chunk', () => {
        const files = pfs.at(tmpDir);
        // @ts-expect-error Blocking writes accept only a single chunk.
        assert.throws(() => files.sync.write('data', ['a']), TypeError);
        assert.strictEqual(files.sync.exists('data'), false);
      });

      it('propagates source errors and removes incomplete atomic output', async () => {
        const files = pfs.at(tmpDir);
        const failure = new Error('source failed');
        files.sync.write('data', 'old');

        async function* broken() {
          yield 'partial';
          assert.strictEqual(files.sync.readdir().length, 2);
          assert.strictEqual(files.sync.read('data'), 'old');
          throw failure;
        }

        await assert.rejects(files.write('data', broken(), { atomic: true }), e => e === failure);
        assert.strictEqual(files.sync.read('data'), 'old');
        assert.deepStrictEqual(files.sync.readdir(), ['data']);
      });

      it('closes the source on cancellation and keeps only ordinary partial writes', async () => {
        const files = pfs.at(tmpDir);
        for (const atomic of [false, true]) {
          files.sync.write('data', 'old');
          const controller = new AbortController();
          let closed = false;
          async function* events() {
            try {
              yield 'first';
              controller.abort();
              yield 'second';
              assert.fail('Read past cancellation');
            }
            finally {
              closed = true;
            }
          }

          await assert.rejects(files.write('data', events(), {
            atomic, signal: controller.signal
          }), { name: 'AbortError' });
          assert(closed);
          assert.strictEqual(files.sync.read('data'), atomic ? 'old' : 'first');
          assert.deepStrictEqual(files.sync.readdir(), ['data']);
        }
      });

      it('closes the iterator when the destination rejects a write', async () => {
        const files = pfs.at(tmpDir);
        files.sync.write('data', 'original');
        let closed = false;
        function* chunks() {
          try {
            yield 'first';
            assert.fail('Read past a write error');
          }
          finally {
            closed = true;
          }
        }

        await assert.rejects(files.write('data', chunks(), { flag: 'r' }), { code: 'EBADF' });
        assert(closed);
        assert.strictEqual(files.sync.read('data'), 'original');
      });

      it('rejects invalid object-mode chunks and destroys the stream', async () => {
        const files = pfs.at(tmpDir);
        const source = Readable.from([{ type: 'Buffer', data: [42] }]);
        await assert.rejects(files.write('data', source, { atomic: true }), TypeError);
        assert(source.destroyed);
        assert.deepStrictEqual(files.sync.readdir(), []);
      });

      it('handles Readable errors while the destination is opening', async () => {
        const files = pfs.at(tmpDir);
        const source = files.createReadStream('missing');
        const options = { parents: true, atomic: true };
        await assert.rejects(files.write('out/file', source, options), {
          code: 'ENOENT', path: files.resolve('missing')
        });
        assert(source.destroyed);
        assert.strictEqual(files.sync.exists('out/file'), false);
      });

      it('handles a shared signal aborted before the file stream opens', async () => {
        const files = pfs.at(tmpDir);
        files.sync.write('input', 'data');
        const signal = AbortSignal.abort();
        const source = files.createReadStream('input', { signal });
        const closed = new Promise<void>(resolve => { source.once('close', resolve); });

        await assert.rejects(files.write('out/file', source, { parents: true, signal }), {
          name: 'AbortError'
        });
        await closed;
        assert.strictEqual(files.sync.exists('out'), false);
      });

      it('closes the source without reading when only the writer is already cancelled', async () => {
        const files = pfs.at(tmpDir);
        const failure = new Error('cancelled');
        const signal = AbortSignal.abort(failure);
        const source = new Readable({ read() { assert.fail('Unexpected read'); } });

        await assert.rejects(files.write('output', source, { signal }), error => error === failure);
        assert(source.destroyed);
        assert.strictEqual(files.sync.exists('output'), false);
      });

      it('cancels a Readable waiting for its first chunk', async () => {
        const files = pfs.at(tmpDir);
        const controller = new AbortController();
        const source = new Readable({ read() { controller.abort(); } });
        await assert.rejects(files.write('data', source, {
          atomic: true, signal: controller.signal
        }), { name: 'AbortError' });
        assert(source.destroyed);
        assert.deepStrictEqual(files.sync.readdir(), []);
      });
    });

    it('rejects atomic writes through links even for identical bytes', async () => {
      const files = pfs.at(tmpDir);
      files.sync.write('text', 'same');
      files.sync.symlink('text', 'link');
      const options = { ifChanged: true, atomic: true };
      const code = 'ERR_FS_ATOMIC_TARGET';

      assert.strictEqual(await files.write('link', 'same', { ifChanged: true }), 'unchanged');
      await assert.rejects(files.write('link', 'same', options), { code });
      assert.throws(() => files.sync.write('link', 'same', options), { code });
      assert(files.sync.lstat('link').isSymbolicLink());
    });

    it('uses walk paths directly between source and output contexts', async () => {
      const files = pfs.at(tmpDir);
      const src = files.at('src');
      const dist = files.at('dist');
      src.sync.write('nested/file.ts', 'hello', { parents: true });

      for (const result of ['written', 'unchanged']) {
        for await (const entry of src.walk()) {
          if (entry.type !== 'file') continue;
          const data = await src.read(entry.path);
          const output = entry.path.replace(/\.ts$/, '.js');

          assert.strictEqual(
            await dist.write(output, data, { parents: true, ifChanged: true }),
            result
          );
        }

        assert.strictEqual(await dist.read('nested/file.js'), 'hello');
        assert.strictEqual(src.sync.exists('nested/file.js'), false);
      }
    });
  });
});
