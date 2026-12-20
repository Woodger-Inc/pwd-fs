import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { createTempFs, type WriteResult } from '../index';
import { fileSystemCases } from '../test-utils';

function count(value: unknown) {
  if (typeof value !== 'number') throw new TypeError('Expected a number');
  return value;
}

describe('FileSystem', () => {
  describe('#update', () => {
    it('uses one encoding for reading, transforming and comparing bytes', async () => {
      await using files = await createTempFs();
      const options = { encoding: 'latin1', atomic: true, ifChanged: true } as const;
      files.sync.write('message', Buffer.from('café', 'latin1'));
      fs.linkSync(files.resolve('message'), files.resolve('original'));

      const written: WriteResult = await files.update('message', text =>
        Promise.resolve(text.replace('café', 'thé')), options);
      const skipped: WriteResult = files.sync.update('message', text => text, options);

      assert.strictEqual(written, 'written');
      assert.strictEqual(skipped, 'unchanged');
      assert.deepStrictEqual(files.sync.readBuffer('message'), Buffer.from('thé', 'latin1'));
      assert.strictEqual(files.sync.read('original', 'latin1'), 'café');
    });

    it('requires an existing file and skips the callback on read failure', async () => {
      await using files = await createTempFs();
      const fail = () => assert.fail('Unexpected transformation');

      for (const { files: context, assertError } of fileSystemCases(files)) {
        await assertError(() => context.update('missing', fail), { code: 'ENOENT' });
        await assertError(() => context.updateJson('missing', count, fail), { code: 'ENOENT' });
      }
      assert.deepStrictEqual(files.sync.readdir(), []);
    });

    it('rejects append flags and invalid replacements before writing', async () => {
      await using files = await createTempFs();
      files.sync.write('file', 'original');
      const options = { atomic: false, flag: 'a' };

      await assert.rejects(files.update('file', text => text, options), TypeError);
      // @ts-expect-error A text update must return a string.
      await assert.rejects(files.update('file', () => Buffer.from('invalid')), TypeError);
      // @ts-expect-error A synchronous updater cannot return a promise.
      assert.throws(() => files.sync.update('file', () => Promise.reject(new Error())), TypeError);
      assert.strictEqual(files.sync.read('file'), 'original');
    });
  });

  describe('#updateJson', () => {
    it('infers the decoded type and compares the serialized result including spaces', async () => {
      await using files = await createTempFs();
      const file = 'config.json';
      const options = { spaces: 2, atomic: true, ifChanged: true };
      files.sync.writeJson(file, { port: 8080 });
      function config(value: unknown) {
        if (!value || typeof value !== 'object' || !('port' in value)) throw new TypeError();
        return { port: count(value.port) };
      }

      const result = await files.updateJson(
        file,
        value => Promise.resolve(config(value)),
        current => Promise.resolve({ port: current.port + 1 }),
        options
      );

      assert.strictEqual(result, 'written');
      assert.strictEqual(files.sync.read(file), JSON.stringify({ port: 8081 }, null, 2));
      assert.strictEqual(files.sync.updateJson(file, config, v => v, options), 'unchanged');
      assert.strictEqual(files.sync.updateJson(file, config, v => v, { ifChanged: true }), 'written');
      assert.strictEqual(files.sync.read(file), '{"port":8081}');
    });

    it('leaves the original intact on parse, decoder and serialization errors', async () => {
      await using files = await createTempFs();
      files.sync.write('broken', '{');
      files.sync.write('data', 'null');
      const fail = () => assert.fail('Unexpected transformation');

      await assert.rejects(files.updateJson('broken', count, fail), SyntaxError);
      assert.throws(() => files.sync.updateJson('data', count, fail), TypeError);
      await assert.rejects(files.updateJson('data', v => v, () => 1n), TypeError);
      assert.strictEqual(files.sync.read('broken'), '{');
      assert.strictEqual(files.sync.read('data'), 'null');
    });

    it('rejects promises in either synchronous callback', async () => {
      await using files = await createTempFs();
      files.sync.writeJson('data', 1);
      const rejected = () => Promise.reject(new Error('unexpected promise'));

      // @ts-expect-error A synchronous decoder cannot return a promise.
      assert.throws(() => files.sync.updateJson('data', rejected, v => v), TypeError);
      // @ts-expect-error A synchronous updater cannot return a promise.
      assert.throws(() => files.sync.updateJson('data', count, rejected), TypeError);
      assert.strictEqual(files.sync.readJson('data'), 1);
    });

    it('checks cancellation before reading and after each callback', async () => {
      await using files = await createTempFs();
      files.sync.writeJson('data', 1);
      const reason = Object.assign(new Error('cancelled'), { code: 'STOP' });
      for (const { files: context, assertError } of fileSystemCases(files)) {
        const controller = new AbortController();
        const { signal } = controller;
        function cancel() {
          controller.abort(reason);
          return 2;
        }
        const fail = () => assert.fail('Unexpected transformation');
        await assertError(() => context.updateJson('data', cancel, fail, { signal }), reason);
        await assertError(() => context.update('missing', fail, { signal }), reason);
      }

      const controller = new AbortController();
      await assert.rejects(files.updateJson('data', count, value => {
        controller.abort(reason);
        return value + 1;
      }, { signal: controller.signal }), reason);
      assert.strictEqual(files.sync.readJson('data'), 1);
    });
  });

  describe('update ordering', { timeout: 5000 }, () => {
    it('serializes text and JSON updates across contexts while other paths proceed', async () => {
      await using files = await createTempFs();
      const nested = files.at('nested');
      nested.sync.writeJson('count', 1, { parents: true });
      files.sync.write('other', 'a');
      const release = Promise.withResolvers<void>();

      const first = files.update('nested/count', async text => {
        await release.promise;
        return text + '0';
      });
      const second = nested.updateJson('./count', count, value => value + 1);
      const third = files.update(nested.resolve('count'), text => text + '2');

      try {
        assert.strictEqual(await files.update('other', text => text + 'b'), 'written');
        assert.throws(() => nested.sync.update('count', text => text), {
          code: 'ERR_FS_UPDATE_BUSY', path: nested.resolve('count')
        });
      }
      finally {
        release.resolve();
        await Promise.all([first, second, third]);
      }
      assert.strictEqual(nested.sync.readJson('count'), 112);
    });

    it('cancels a queued call without releasing or poisoning the next turn', async () => {
      await using files = await createTempFs();
      files.sync.writeJson('count', 0);
      const controller = new AbortController();
      const release = Promise.withResolvers<void>();
      const failure = new Error('transform failed');
      const first = files.update('count', async () => {
        await release.promise;
        throw failure;
      });
      const cancelled = files.update('count', () => assert.fail(), { signal: controller.signal });
      const next = files.updateJson('count', count, value => value + 1);

      try {
        controller.abort();
        await assert.rejects(cancelled, { name: 'AbortError' });
      }
      finally {
        release.resolve();
        await assert.rejects(first, reason => reason === failure);
        await next;
      }
      assert.strictEqual(files.sync.readJson('count'), 1);
    });

    it('rejects updates of another busy path inside a synchronous callback', async () => {
      await using files = await createTempFs();
      files.sync.writeJson('count', 1);
      files.sync.write('other', 'a');
      const busy = { code: 'ERR_FS_UPDATE_BUSY', path: files.resolve('count') };
      const first = files.updateJson('count', count, n => n + 1);
      let nested: Promise<WriteResult> | undefined;
      let deferred: Promise<WriteResult> | undefined;

      files.sync.update('other', text => {
        nested = files.updateJson('count', count, n => n + 10);
        deferred = Promise.resolve().then(() => files.update('count', value => value + '0'));
        return text + 'b';
      });

      assert(nested && deferred);
      await Promise.all([first, assert.rejects(nested, busy), deferred]);
      assert.strictEqual(files.sync.readJson('count'), 20);
      assert.strictEqual(files.sync.read('other'), 'ab');
    });

    it('rejects nested updates of a busy path and releases it on failure', async () => {
      await using files = await createTempFs();
      files.sync.writeJson('count', 1);
      const busy = { code: 'ERR_FS_UPDATE_BUSY', path: files.resolve('count') };
      await assert.rejects(files.update('count', async text => {
        await files.updateJson('count', count, value => value + 1);
        return text;
      }), busy);
      assert.throws(() => files.sync.updateJson('count', count, value => {
        files.sync.update('count', () => '0');
        return value;
      }), busy);
      assert.strictEqual(files.sync.updateJson('count', count, n => n + 1), 'written');
      assert.strictEqual(files.sync.readJson('count'), 2);
    });
  });
});
