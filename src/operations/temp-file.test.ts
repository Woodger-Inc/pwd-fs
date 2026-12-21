import { strict as assert } from 'node:assert';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createTempFs, type TemporaryFile, type TemporaryFileSync } from '../index';

describe('FileSystem', () => {
  describe('#tempFile', () => {
    it('creates unique files in the calling context and removes them on scope exit', async () => {
      await using files = await createTempFs();
      const out = files.at('out');
      out.sync.mkdir();
      {
        await using first: TemporaryFile = await out.tempFile('export-');
        using second: TemporaryFileSync = out.sync.tempFile('export-');

        assert.notStrictEqual(first.path, second.path);
        for (const file of [first, second]) {
          assert(Object.isFrozen(file));
          assert.strictEqual(path.dirname(file.path), out.pwd);
          assert(path.basename(file.path).startsWith('export-'));
          const stats = out.sync.stat(file.path);
          assert(stats.isFile());
          assert.strictEqual(stats.size, 0);
          if (process.platform !== 'win32') assert.strictEqual(stats.mode & 0o077, 0);
        }

        await first.write('a');
        await first.write(['b', Uint8Array.of(99)]);
        second.write('ab');
        second.write(Buffer.from('c'));

        assert.strictEqual(out.sync.read(first.path), 'abc');
        assert.strictEqual(out.sync.read(second.path), 'abc');
      }

      assert.deepStrictEqual(out.sync.readdir(), []);
    });

    it('cleans up partial output on failure in both interfaces', async () => {
      await using files = await createTempFs();
      const failure = new Error('export failed');
      function* parts() {
        yield 'partial';
        throw failure;
      }

      await assert.rejects(async () => {
        await using file = await files.tempFile();
        await file.write(parts());
      }, error => error === failure);
      assert.throws(() => {
        using file = files.sync.tempFile();
        file.write('partial');
        throw failure;
      }, error => error === failure);
      assert.deepStrictEqual(files.sync.readdir(), []);
    });

    it('closes once and rejects later writes without recreating the file', async () => {
      await using files = await createTempFs();
      const first = await files.tempFile();
      const second = files.sync.tempFile();
      await Promise.all([first[Symbol.asyncDispose](), first[Symbol.asyncDispose]()]);
      second[Symbol.dispose]();
      second[Symbol.dispose]();

      await assert.rejects(first.write('late'), { code: 'EBADF', path: first.path });
      assert.throws(() => second.write('late'), { code: 'EBADF', path: second.path });
      assert.deepStrictEqual(files.sync.readdir(), []);
    });

    it('preserves replacements when the original files move', async () => {
      await using files = await createTempFs();
      const paths: string[] = [];
      {
        await using first = await files.tempFile();
        using second = files.sync.tempFile();
        for (const file of [first, second]) {
          paths.push(file.path);
          files.sync.rename(file.path, file.path + '.saved');
          files.sync.write(file.path, 'other');
          await file.write('original');
        }
      }

      for (const file of paths) {
        assert.strictEqual(files.sync.read(file), 'other');
        assert.strictEqual(files.sync.read(file + '.saved'), 'original');
      }
    });

    it('requires an existing parent and a single name fragment', async () => {
      await using files = await createTempFs();
      const missing = files.at('missing');
      await assert.rejects(missing.tempFile(), { code: 'ENOENT' });
      assert.throws(() => missing.sync.tempFile(), { code: 'ENOENT' });

      const invalid = ['', '.', '..', '../escape', 'dir\\file', 'C:prefix', 'data:stream', 'bad\0name'];
      for (const prefix of invalid) {
        await assert.rejects(files.tempFile(prefix), TypeError);
        assert.throws(() => files.sync.tempFile(prefix), TypeError);
      }
      assert.deepStrictEqual(files.sync.readdir(), []);
    });
  });
});
