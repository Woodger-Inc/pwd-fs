import { strict as assert } from 'node:assert';
import { Readable } from 'node:stream';
import { describe, it } from 'node:test';
import { createTempFs, type JsonLineInfo } from '../index';
import { fileSystemCases } from '../test-utils';

describe('#readJsonLines', () => {
  it('decodes lazily with one-based locations and the original line text', async () => {
    await using files = await createTempFs();
    function decode(value: unknown, info: JsonLineInfo) {
      assert.strictEqual(info.path, files.resolve('data'));
      assert.strictEqual(typeof value, 'number');
      return String(info.lineNumber) + '=' + info.line;
    }
    const asyncLines: AsyncIterableIterator<string> = files.readJsonLines('data',
      async (value, info) => decode(value, info));
    const syncLines: IterableIterator<string> = files.sync.readJsonLines('data', decode);
    files.sync.write('data', ' 1.0 \r\n2\n3');
    const expected = ['1= 1.0 ', '2=2', '3=3'];
    assert.deepStrictEqual(await Array.fromAsync(asyncLines), expected);
    assert.deepStrictEqual([...syncLines], expected);
  });

  it('handles split UTF-8 and CRLF at the exact byte limit', async () => {
    await using files = await createTempFs();
    const first = 'a'.repeat(65534) + '🌍';
    const second = 'b'.repeat(65533);
    for (const value of [first, second]) {
      const line = JSON.stringify(value);
      const maxLineBytes = Buffer.byteLength(line);
      files.sync.write('data', line + '\r\nnull');
      for (const { files: context } of fileSystemCases(files)) {
        const records = context.readJsonLines('data', { maxLineBytes });
        assert.deepStrictEqual(await Array.fromAsync(records), [value, null]);
      }
      const options = { maxLineBytes: maxLineBytes - 1 };
      const expected = { name: 'RangeError', path: files.resolve('data'), lineNumber: 1 };
      await assert.rejects(Array.fromAsync(files.readJsonLines('data', options)), expected);
      assert.throws(() => [...files.sync.readJsonLines('data', options)], expected);
    }
  });

  it('enforces the limit before the end of a long unterminated record', async () => {
    await using files = await createTempFs();
    files.sync.write('data', '42\n' + 'a'.repeat(150000));
    await assert.rejects(Array.fromAsync(files.readJsonLines('data', { maxLineBytes: 64 })),
      { name: 'RangeError', path: files.resolve('data'), lineNumber: 2 });
    assert.throws(() => files.sync.readJsonLines('missing', { maxLineBytes: 0 }).next(), RangeError);
  });

  it('rejects blank, incomplete, BOM-prefixed and invalid UTF-8 records with their location', async () => {
    await using files = await createTempFs();
    const invalid = Buffer.from([34, 255, 34]);
    for (const tail of ['\n', '  ', '{"id":', '\uFEFFnull', invalid]) {
      files.sync.write('data', 'true\n');
      files.sync.append('data', tail);
      const expected = { name: 'SyntaxError', path: files.resolve('data'), lineNumber: 2 };
      await assert.rejects(Array.fromAsync(files.readJsonLines('data')), expected);
      assert.throws(() => [...files.sync.readJsonLines('data')], expected);
    }
  });

  it('preserves decoder errors and rejects promises in a blocking decoder', async () => {
    await using files = await createTempFs();
    files.sync.write('data', '42');
    const failure = new Error('decoder');
    function decode(): never {
      throw failure;
    }
    await assert.rejects(files.readJsonLines('data', decode).next(), error => error === failure);
    assert.throws(() => files.sync.readJsonLines('data', decode).next(), error => error === failure);
    // @ts-expect-error The blocking interface rejects asynchronous decoders.
    const bad = files.sync.readJsonLines('data', async () => 0);
    assert.throws(() => bad.next(), TypeError);
  });

  it('stops between records in one block, including on early return', async () => {
    await using files = await createTempFs();
    files.sync.write('data', '1\ninvalid');
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const iterator = files.readJsonLines('data', options);
    const blocking = files.sync.readJsonLines('data', options);
    assert.strictEqual((await iterator.next()).value, 1);
    assert.strictEqual(blocking.next().value, 1);
    controller.abort();
    await assert.rejects(iterator.next(), { name: 'AbortError' });
    assert.throws(() => blocking.next(), { name: 'AbortError' });
    for await (const value of files.readJsonLines('data')) {
      assert.strictEqual(value, 1);
      break;
    }
    await files.remove('data');
  });
});

describe('JSON Lines output', () => {
  it('consumes async sources in order and respects backpressure', async () => {
    await using files = await createTempFs();
    async function* events() {
      yield { id: 1 };
      assert.strictEqual(files.sync.read('events'), '{"id":1}\n');
      yield 'π';
    }
    await files.writeJsonLines('events', events());
    await files.appendJsonLines('events', Readable.from([{ id: 2 }]));
    assert.strictEqual(await files.read('events'), '{"id":1}\n"π"\n{"id":2}\n');
  });

  it('leaves the destination intact and closes the producer on serialization errors', async () => {
    await using root = await createTempFs();
    root.sync.write('data', 'old');
    for (const { files, assertError } of fileSystemCases(root)) {
      let closed = false;
      function* invalid() {
        try {
          yield 1;
          yield 2n;
        }
        finally {
          closed = true;
        }
      }
      const expected = { name: 'TypeError', path: root.resolve('data'), lineNumber: 2 };
      await assertError(() => files.writeJsonLines('data', invalid(), { atomic: true }), expected);
      assert.strictEqual(closed, true);
      assert.strictEqual(await files.read('data'), 'old');
      assert.deepStrictEqual(await files.readdir(), ['data']);
    }
  });

  it('rejects invalid sources and options before creating parents or replacing bytes', async () => {
    await using root = await createTempFs();
    root.sync.write('data', 'old');
    for (const { files, assertError } of fileSystemCases(root)) {
      const options = { parents: true, ifChanged: true };
      await assertError(() => files.writeJsonLines('missing/data', [1], options), { name: 'TypeError' });
      assert.strictEqual(await files.exists('missing'), false);
      // @ts-expect-error Non-iterable records must fail before truncation.
      await assertError(() => files.writeJsonLines('data', {}), { name: 'TypeError' });
      assert.strictEqual(await files.read('data'), 'old');
    }
  });

  it('propagates Readable failures and cancels atomic writes before publication', async () => {
    await using root = await createTempFs();
    await assert.rejects(root.writeJsonLines('file', root.createReadStream('missing'), { atomic: true }),
      { code: 'ENOENT' });
    for (const { files, assertError } of fileSystemCases(root)) {
      const controller = new AbortController();
      function* records() {
        yield 1;
        controller.abort();
        yield 2;
      }
      const options = { atomic: true, flag: 'wx', signal: controller.signal } as const;
      await assertError(() => files.writeJsonLines('file', records(), options), { name: 'AbortError' });
      assert.deepStrictEqual(await files.readdir(), []);
    }
  });
});
