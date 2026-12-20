import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { createFs, createTempFs, type WriteOptions } from '../index';
import { createTmpDir, removeFixtureTree } from '../test-utils';

describe('FileSystem', () => {
  describe('#writeJson', () => {
    it('replaces UTF-8 JSON even when reusing text write options', async () => {
      await using files = await createTempFs();
      const options: WriteOptions = { flag: 'a', encoding: 'utf16le', parents: true };
      const value = { name: 'файл' };

      for (const context of [files, files.sync]) {
        await context.writeJson('out/data.json', null, options);
        await context.writeJson('out/data.json', value, options);
        assert.strictEqual(await context.read('out/data.json'), JSON.stringify(value));
      }
    });

    it('supports UTF-8 and optional indentation in both interfaces', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      const value = { name: 'файл', count: 3, valid: true };

      await files.writeJson('data.json', value, { spaces: 2, atomic: true });

      assert.strictEqual(files.sync.read('data.json'), JSON.stringify(value, null, 2));
      assert.deepStrictEqual(files.sync.readJson('data.json'), value);

      files.sync.writeJson('data.json', [null, 1], { atomic: true });

      assert.strictEqual(await files.read('data.json'), '[null,1]');
      assert.deepStrictEqual(await files.readJson('data.json'), [null, 1]);
    });

    it('serializes before opening the destination', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.writeJson('data.json', true);

      await assert.rejects(files.writeJson('data.json', undefined), TypeError);
      await assert.rejects(files.writeJson('data.json', 42, { spaces: -1 }), RangeError);
      assert.throws(() => files.sync.writeJson('data.json', 1n), TypeError);
      assert.strictEqual(await files.readJson('data.json'), true);
    });

    it('validates values before creating directories', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      const options = { parents: true, ifChanged: true, atomic: true };
      const file = 'settings/config.json';

      await assert.rejects(files.writeJson(file, undefined, options), TypeError);
      assert.throws(() => files.sync.writeJson(file, 1n, options), TypeError);
      assert.strictEqual(files.sync.exists('settings'), false);
    });

    it('compares serialized bytes including indentation', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      const options = { parents: true, ifChanged: true, atomic: true };
      const data = { count: 2 };
      const file = 'settings/config.json';

      assert.strictEqual(files.sync.writeJson(file, data, options), 'written');
      assert.strictEqual(await files.writeJson(file, data, options), 'unchanged');
      assert.strictEqual(await files.writeJson(file, data, { ...options, spaces: 2 }), 'written');
      assert.strictEqual(files.sync.writeJson(file, data, { ...options, spaces: 2 }), 'unchanged');
      assert.strictEqual(files.sync.read(file), JSON.stringify(data, null, 2));
    });
  });

  describe('#readJson', () => {
    it('decodes parsed values and awaits asynchronous decoders', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.writeJson('count', 42);
      function count(value: unknown) {
        if (typeof value !== 'number') throw new TypeError('Expected a number');
        return value + 1;
      }

      const result: number = await files.readJson('count', value => Promise.resolve(count(value)));
      const immediate: number = files.sync.readJson('count', count);

      assert.strictEqual(result, 43);
      assert.strictEqual(immediate, 43);
      assert.strictEqual(await files.readJsonIfExists('count', count), 43);
      assert.strictEqual(files.sync.readJsonIfExists('count', count), 43);

      files.sync.writeJson('nothing', null);

      assert.strictEqual(await files.readJsonIfExists('nothing'), null);
      assert.strictEqual(files.sync.readJsonIfExists('nothing'), null);
      await assert.rejects(files.readJson('nothing', count), TypeError);
      assert.throws(() => files.sync.readJson('nothing', count), TypeError);

      const asyncDecoder = () => Promise.reject(new Error('async'));
      // @ts-expect-error A synchronous reader cannot run asynchronous decoders.
      assert.throws(() => files.sync.readJson('count', asyncDecoder), TypeError);
    });

    it('rejects a decoder promise from another context without an unhandled rejection', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.writeJson('count', 42);
      const decode = (): unknown => runInNewContext('Promise.reject(new Error("async"))');

      assert.throws(() => files.sync.readJson('count', decode), TypeError);
      // Let Node.js report any unhandled rejection before the test finishes.
      await setImmediate();
    });

    it('propagates filesystem and parse errors', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));

      await assert.rejects(files.readJson('missing'), { code: 'ENOENT' });

      files.sync.write('bad.json', '{');

      await assert.rejects(files.readJson('bad.json'), SyntaxError);
      assert.throws(() => files.sync.readJson('bad.json'), SyntaxError);
    });
  });

  describe('#readJsonIfExists', () => {
    it('skips the decoder for missing files', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      const fail = () => assert.fail('The decoder received a missing file');

      assert.strictEqual(await files.readJsonIfExists('missing', fail), undefined);
      assert.strictEqual(files.sync.readJsonIfExists('missing', fail), undefined);
    });

    it('propagates ENOENT from the decoder', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      const error = Object.assign(new Error('Decoder failure'), { code: 'ENOENT' });
      const fail = () => {
        throw error;
      };

      files.sync.writeJson('data', false);

      await assert.rejects(files.readJsonIfExists('data', () => Promise.reject(error)), error);
      assert.throws(() => files.sync.readJsonIfExists('data', fail), error);
    });

    it('propagates syntax errors in existing files', async (t) => {
      const files = createFs(createTmpDir());
      t.after(() => removeFixtureTree(files.pwd));
      files.sync.write('bad', '{');

      await assert.rejects(files.readJsonIfExists('bad'), SyntaxError);
      assert.throws(() => files.sync.readJsonIfExists('bad'), SyntaxError);
    });
  });
});
