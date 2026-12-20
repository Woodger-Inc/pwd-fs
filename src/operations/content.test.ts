import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { createTempFs, type HashOptions } from '../index';
import { fileSystemCases } from '../test-utils';

describe('FileSystem', () => {
  describe('#hash', () => {
    it('defaults to SHA-256 in hex and hashes empty files', async () => {
      await using files = await createTempFs();
      files.sync.write('empty', '');
      const expected = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

      assert.strictEqual(await files.hash('empty'), expected);
      assert.strictEqual(files.sync.hash('empty'), expected);
    });

    it('hashes raw bytes across blocks and encodes only the digest', async () => {
      await using files = await createTempFs();
      const data = Buffer.alloc(2 * 64 * 1024 + 17, Buffer.from([0, 255, 128, 10, 13]));
      const src = files.at('src');
      src.sync.write('binary', data, { parents: true });
      const digest = createHash('sha512').update(data).digest();

      for (const context of [src, src.sync]) {
        assert.strictEqual(await context.hash('binary', 'sha512'), digest.toString('hex'));
        for (const encoding of ['base64', 'base64url'] as const) {
          const result = await context.hash('binary', { algorithm: 'sha512', encoding });
          assert.strictEqual(result, digest.toString(encoding));
        }
      }
    });

    it('rejects unsupported algorithms and invalid output encodings', async () => {
      await using files = await createTempFs();
      files.sync.write('file', 'text');
      const invalid = { encoding: 'utf8' } as unknown as HashOptions;

      await assert.rejects(files.hash('file', 'not-a-digest'), Error);
      assert.throws(() => files.sync.hash('file', 'not-a-digest'), Error);
      await assert.rejects(files.hash('file', invalid), TypeError);
      assert.throws(() => files.sync.hash('file', invalid), TypeError);
    });
  });

  describe('#equals', () => {
    it('distinguishes empty files, a common prefix and a difference in the final block', async () => {
      await using files = await createTempFs();
      const src = files.at('src');
      src.sync.mkdir();
      const block = Buffer.alloc(64 * 1024, 0xff);
      const longer = Buffer.concat([block, Buffer.from([0x80])]);

      async function compare(left: Buffer, right: Buffer, expected: boolean) {
        src.sync.write('left', left);
        src.sync.write('right', right);
        assert.strictEqual(await src.equals('left', 'right'), expected);
        assert.strictEqual(src.sync.equals('left', 'right'), expected);
      }

      await compare(Buffer.alloc(0), Buffer.alloc(0), true);
      await compare(block, block, true);
      await compare(block, longer, false);
      await compare(longer, Buffer.concat([block, Buffer.from([0x81])]), false);
      await compare(longer, Buffer.from(longer), true);
    });

    it('compares aligned bytes when one file returns a short read', async (t) => {
      await using files = await createTempFs();
      files.sync.write('left', 'the same contents');
      files.sync.write('right', 'the same contents');
      const open = fs.promises.open;
      t.mock.method(fs.promises, 'open', async (file: string, flags: string) => {
        const handle = await open(file, flags);
        const read = handle.read.bind(handle);
        t.mock.method(handle, 'read', (buffer: Buffer) => read(buffer, 0, 3, null), { times: 1 });
        return handle;
      }, { times: 1 });

      assert.strictEqual(await files.equals('left', 'right'), true);

      const readSync = fs.readSync;
      t.mock.method(fs, 'readSync', (fd: number, buffer: Buffer) =>
        readSync(fd, buffer, 0, 3, null), { times: 1 });
      assert.strictEqual(files.sync.equals('left', 'right'), true);
    });

    it('stops on a differing first block and closes both descriptors', async (t) => {
      await using files = await createTempFs();
      const data = Buffer.alloc(3 * 64 * 1024);
      files.sync.write('left', data);
      data[0] = 1;
      files.sync.write('right', data);
      const open = t.mock.method(fs, 'openSync');
      const read = t.mock.method(fs, 'readSync');

      assert.strictEqual(files.sync.equals('left', 'right'), false);
      const bytes = read.mock.calls.reduce((total, call) => total + (call.result ?? 0), 0);
      assert(bytes > 0 && bytes < data.length * 2);
      for (const { result: fd } of open.mock.calls) {
        assert(fd !== undefined);
        assert.throws(() => fs.fstatSync(fd), { code: 'EBADF' });
      }
    });
  });

  describe('file content', () => {
    it('follows links and accepts absolute paths in a derived context', async () => {
      await using files = await createTempFs();
      files.sync.write('data', 'value');
      files.sync.mkdir('nested');
      files.sync.symlink('data', 'nested/link');
      const nested = files.at('nested');
      const target = files.resolve('data');
      const digest = files.sync.hash('data');

      for (const context of [nested, nested.sync]) {
        assert.strictEqual(await context.hash('link'), digest);
        assert.strictEqual(await context.equals('link', target), true);
      }
    });

    it('propagates missing file errors and checks cancellation before opening', async () => {
      await using files = await createTempFs();
      files.sync.write('file', 'value');
      const reason = Object.assign(new Error('cancelled'), { code: 'STOP' });
      const options = { signal: AbortSignal.abort(reason) };
      const missing = { code: 'ENOENT', path: files.resolve('missing') };

      for (const { files: context, assertError } of fileSystemCases(files)) {
        await assertError(() => context.hash('missing'), missing);
        await assertError(() => context.equals('file', 'missing'), missing);
        await assertError(() => context.equals('missing', 'missing'), missing);
        await assertError(() => context.hash('missing', options), reason);
        await assertError(() => context.equals('missing', 'file', options), reason);
      }
    });

    it('closes open handles when cancelled during a read', async (t) => {
      await using files = await createTempFs();
      files.sync.write('file', 'value');
      const controller = new AbortController();
      const open = fs.promises.open;
      const opened = t.mock.method(fs.promises, 'open', async (file: string, flags: string) => {
        const handle = await open(file, flags);
        const read = handle.read.bind(handle);
        t.mock.method(handle, 'read', async (buffer: Buffer) => {
          const result = await read(buffer);
          controller.abort();
          return result;
        });
        return handle;
      });

      await assert.rejects(files.equals('file', 'file', { signal: controller.signal }), {
        name: 'AbortError'
      });
      assert.strictEqual(opened.mock.callCount(), 2);
      for (const call of opened.mock.calls) {
        const handle = await call.result;
        assert(handle);
        await assert.rejects(handle.stat(), { code: 'EBADF' });
      }
    });
  });
});
