import { strict as assert } from 'node:assert';
import { once } from 'node:events';
import fs from 'node:fs';
import { finished, pipeline } from 'node:stream/promises';
import { describe, it } from 'node:test';
import { createTempFs, type WriteStreamOptions } from '../index';

describe('FileSystem', () => {
  describe('#createWriteStream', { timeout: 5000 }, () => {
    it('pipes bytes between contexts and closes the resolved destination', async () => {
      await using files = await createTempFs();
      const dest = files.at('out');
      await dest.mkdir();
      const data = Buffer.from([0, 1, 128, 255]);
      files.sync.write('input', data);
      const options: WriteStreamOptions = { highWaterMark: 2, mode: 0o600 };
      const shared = { ...options, fd: -1, autoClose: false, emitClose: false };
      const output: fs.WriteStream = dest.createWriteStream('copy', shared);

      assert(output instanceof fs.WriteStream);
      assert.strictEqual(output.path, dest.resolve('copy'));
      assert.strictEqual(output.writableHighWaterMark, 2);
      await pipeline(files.createReadStream('input', { highWaterMark: 1 }), output);

      assert(output.closed);
      assert.deepStrictEqual(dest.sync.readBuffer('copy'), data);
      if (process.platform !== 'win32') {
        assert.strictEqual(dest.sync.stat('copy').mode & 0o777, 0o600);
      }
    });

    it('encodes string chunks and supports positional writes and appends', async () => {
      await using files = await createTempFs();
      const file = files.resolve('data');
      const first = files.createWriteStream(file, 'latin1');
      await finished(first.end('café'));

      const patch = files.createWriteStream(file, { flag: 'r+', start: 1 });
      await finished(patch.end('A'));
      const append = files.createWriteStream(file, { flag: 'a', encoding: 'hex' });
      await finished(append.end('21'));

      assert.deepStrictEqual(files.sync.readBuffer('data'), Buffer.from('cAfé!', 'latin1'));
    });

    it('reports missing parents and exclusive creation errors on the stream', async () => {
      await using files = await createTempFs();
      const missing = files.createWriteStream('out/file');
      await assert.rejects(finished(missing), { code: 'ENOENT', path: files.resolve('out/file') });

      files.sync.write('file', 'original');
      const existing = files.createWriteStream('file', { flag: 'wx' });
      await assert.rejects(finished(existing), { code: 'EEXIST' });
      assert.strictEqual(files.sync.read('file'), 'original');
    });

    it('checks options and cancellation before truncating an existing file', async () => {
      await using files = await createTempFs();
      files.sync.write('file', 'keep');
      const reason = new Error('stop');
      const signal = AbortSignal.abort(reason);

      assert.throws(() => files.createWriteStream('file', { signal }), error => error === reason);
      assert.throws(() => files.createWriteStream('file', { highWaterMark: 0 }), RangeError);
      assert.throws(() => files.createWriteStream('file', { start: -1 }), RangeError);
      assert.strictEqual(files.sync.read('file'), 'keep');
    });

    it('destroys the open stream on cancellation', async () => {
      await using files = await createTempFs();
      const controller = new AbortController();
      const stream = files.createWriteStream('file', { signal: controller.signal });
      await once(stream, 'open');
      const pending = finished(stream);
      controller.abort();

      await assert.rejects(pending, { name: 'AbortError' });
      assert(stream.closed);
    });
  });
});
