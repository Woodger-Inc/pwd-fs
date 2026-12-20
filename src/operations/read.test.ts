import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createFs, type OpenBlobOptions, type ReadOptions } from '../index';
import {
  assertFileChild,
  createFixtureTree,
  createTmpDir,
  fileSystemCases,
  removeFixtureTree
} from '../test-utils';

const pfs = createFs();

describe('FileSystem', () => {
  let tingsContent = '';
  let tmpDir = '';

  beforeEach(() => {
    tmpDir = createTmpDir();
    tingsContent = 'fixture payload';

    createFixtureTree({
      [path.join(tmpDir, 'tings.txt')]: {
        type: 'file',
        data: tingsContent
      }
    });
  });

  afterEach(() => {
    removeFixtureTree(tmpDir);
  });

  describe('#readIfExists', () => {
    it('distinguishes missing files from empty text and other read errors', async () => {
      const files = pfs.at(tmpDir);
      files.sync.write('empty', '');

      assert.strictEqual(await files.readIfExists('missing'), undefined);
      assert.strictEqual(files.sync.readIfExists('missing'), undefined);
      assert.strictEqual(await files.readIfExists('empty'), '');
      assert.strictEqual(files.sync.readIfExists('empty'), '');

      const bytes = Buffer.from(tingsContent).toString('hex');

      assert.strictEqual(await files.readIfExists('tings.txt', 'hex'), bytes);
      assert.strictEqual(files.sync.readIfExists('tings.txt', { encoding: 'hex' }), bytes);

      const child = 'tings.txt/child';
      await assertFileChild(
        () => fs.readFileSync(files.resolve(child), 'utf8'),
        () => files.readIfExists(child),
        () => files.sync.readIfExists(child),
        undefined
      );
    });
  });

  describe('#read', () => {
    for (const { api, files, assertError } of fileSystemCases(pfs)) {
      it(`reads file content as a string by default (${api})`, async () => {
        const content = await files.read(path.join(tmpDir, 'tings.txt'));

        assert.strictEqual(content, tingsContent);
      });

      it(`reports ENOENT for a missing file (${api})`, async () => {
        const missing = path.join(tmpDir, 'missing');

        await assertError(() => files.read(missing), { code: 'ENOENT' });
      });
    }

    it('reports EISDIR for a directory', async () => {
      await assert.rejects(pfs.read(tmpDir), { code: 'EISDIR' });
    });
  });

  describe('#readLines', () => {
    async function checkLines(
      data: string | Buffer,
      expected: string[],
      options?: BufferEncoding | ReadOptions
    ) {
      const files = pfs.at(tmpDir);
      files.sync.write('log', data);

      assert.deepStrictEqual(await Array.fromAsync(files.readLines('log', options)), expected);
      assert.deepStrictEqual([...files.sync.readLines('log', options)], expected);
    }

    it('preserves blank lines and lone CRs without adding a line at EOF', async () => {
      await checkLines('', []);
      await checkLines('\nfirst\r\n\r\nlast\n', ['', 'first', '', 'last']);
      await checkLines('one\rtwo\r', ['one\rtwo\r']);
    });

    it('handles CRLF and a UTF-8 character split across reads in long lines', async () => {
      const block = 64 * 1024;
      const first = 'a'.repeat(block - 1);
      const last = 'b'.repeat(block - 2) + '🌍' + 'c'.repeat(block);

      await checkLines(first + '\r\n' + last, [first, last]);
    });

    it('supports both encoding forms and flushes the decoder at EOF', async () => {
      await checkLines(Buffer.from('café\n', 'latin1'), ['café'], 'latin1');
      await checkLines(Buffer.from('猫\r\n犬', 'utf16le'), ['猫', '犬'], { encoding: 'utf16le' });
      await checkLines(Buffer.from([0xe2, 0x82]), ['\ufffd']);
    });

    for (const { api, files, assertError } of fileSystemCases(pfs)) {
      it(`propagates open errors on the first request (${api})`, async () => {
        const local = files.at(tmpDir);
        const missing = local.readLines('missing');
        await assertError(() => missing.next(), { code: 'ENOENT' });

        const exclusive = local.readLines('tings.txt', { flag: 'wx' });
        await assertError(() => exclusive.next(), { code: 'EEXIST' });
      });

      it(`checks cancellation before opening and between buffered lines (${api})`, async () => {
        const local = files.at(tmpDir);
        pfs.sync.write(local.resolve('log'), 'first\nsecond\n');
        const controller = new AbortController();
        const { signal } = controller;
        const iterator = local.readLines('log', { signal });

        assert.deepStrictEqual(await iterator.next(), { value: 'first', done: false });
        controller.abort(Object.assign(new Error('stop'), { code: 'STOP' }));

        await assertError(() => iterator.next(), { code: 'STOP' });
        await assertError(() => local.readLines('missing', { signal }).next(), { code: 'STOP' });
      });
    }

    it('opens files lazily and closes them when the consumer breaks early', async (t) => {
      const files = pfs.at(tmpDir);
      files.sync.write('log', 'first\nsecond\n');
      const open = t.mock.method(fs.promises, 'open');
      const lines = files.readLines('log');
      assert.strictEqual(open.mock.callCount(), 0);

      for await (const line of lines) {
        assert.strictEqual(line, 'first');
        break;
      }

      const handle = await open.mock.calls[0]?.result;
      assert(handle);
      await assert.rejects(handle.stat(), { code: 'EBADF' });

      const openSync = t.mock.method(fs, 'openSync');
      const syncLines = files.sync.readLines('log');
      assert.strictEqual(openSync.mock.callCount(), 0);

      for (const line of syncLines) {
        assert.strictEqual(line, 'first');
        break;
      }

      const fd = openSync.mock.calls[0]?.result;
      assert(fd !== undefined);
      assert.throws(() => fs.fstatSync(fd), { code: 'EBADF' });
    });
  });

  describe('#readBuffer', () => {
    for (const { api, files } of fileSystemCases(pfs)) {
      it(`returns the original bytes of text and binary files (${api})`, async () => {
        const local = files.at(tmpDir);
        const payload = Buffer.from([0, 255, 1]);
        pfs.sync.write(local.resolve('binary'), payload);

        const text = await files.readBuffer(path.join(tmpDir, 'tings.txt'));

        assert.deepStrictEqual(text, Buffer.from(tingsContent));
        assert.strictEqual(await local.read('binary', 'hex'), '00ff01');
        assert.strictEqual(await local.read('binary', { encoding: 'hex' }), '00ff01');
        assert.deepStrictEqual(await local.readBuffer('binary'), payload);
      });
    }
  });

  describe('#openBlob', () => {
    it('passes the original bytes and MIME type to FormData', async () => {
      const files = pfs.at(tmpDir);
      const bytes = Uint8Array.of(0, 255, 128, 13, 10);
      files.sync.write('data.bin', bytes);
      const options: OpenBlobOptions = { type: 'application/octet-stream' };
      const blob: Blob = await files.openBlob('data.bin', options);

      assert(blob instanceof Blob);
      assert.strictEqual(blob.size, bytes.length);
      const form = new FormData();
      form.append('document', blob, 'upload.bin');
      const part = form.get('document');

      assert(part instanceof File);
      assert.strictEqual(part.name, 'upload.bin');
      assert.strictEqual(part.type, options.type);
      assert.deepStrictEqual(new Uint8Array(await part.arrayBuffer()), bytes);
    });

    it('follows links at absolute paths and leaves the MIME type empty by default', async () => {
      const files = pfs.at(tmpDir);
      files.sync.symlink('tings.txt', 'alias.txt');

      const blob = await pfs.openBlob(files.resolve('alias.txt'));

      assert.strictEqual(blob.type, '');
      assert.strictEqual(await blob.text(), tingsContent);
    });

    it('fails to read a Blob after its backing file changes', async () => {
      const files = pfs.at(tmpDir);
      fs.utimesSync(files.resolve('tings.txt'), 1, 1);
      const blob = await files.openBlob('tings.txt');
      files.sync.write('tings.txt', 'changed');

      await assert.rejects(blob.arrayBuffer(), DOMException);
    });

    it('reports missing files and directories when opening', async () => {
      const files = pfs.at(tmpDir);

      await assert.rejects(files.openBlob('missing'), {
        code: 'ENOENT', path: files.resolve('missing')
      });
      await assert.rejects(files.openBlob('.'), { code: 'EISDIR', path: files.pwd });
    });

    it('checks cancellation before and during opening', async () => {
      const files = pfs.at(tmpDir);
      const controller = new AbortController();
      const { signal } = controller;
      const pending = files.openBlob('tings.txt', { signal });
      controller.abort();

      await assert.rejects(pending, { name: 'AbortError' });
      await assert.rejects(files.openBlob('missing', { signal }), { name: 'AbortError' });
    });
  });
});
