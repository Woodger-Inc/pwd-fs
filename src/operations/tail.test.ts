import { strict as assert } from 'node:assert';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { describe, it, type TestContext } from 'node:test';
import { createTempFs } from '../index';

/** Coordinate changes with a pending read without guessing when the OS has opened the file. */
function waiting(t: TestContext, interval: number) {
  const ready = Promise.withResolvers<void>();
  const schedule = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (fn: () => void, delay: number) => {
    if (delay === interval) ready.resolve();
    return schedule(fn, delay);
  });
  return ready.promise;
}

/** Simulate coalesced notifications or an entirely silent native watcher. */
function watch(t: TestContext) {
  const events = new EventEmitter();
  const close = t.mock.fn();
  const open = t.mock.method(fs, 'watch', (
    _path: string, _options: unknown, notify: (event: string, name: string | null) => void
  ) => {
    events.on('change', notify);
    return Object.assign(events, { close });
  });
  return { events, close, open };
}

describe('FileSystem.tail', { timeout: 5000 }, () => {
  it('reads the last ten lines lazily without scanning the whole prefix', async t => {
    await using files = await createTempFs();
    const { open: watchDirectory } = watch(t);
    const positions: number[] = [];
    const open = fs.promises.open;
    const opening = t.mock.method(fs.promises, 'open', async (file: string, flags: string) => {
      const handle = await open(file, flags);
      const read = handle.read.bind(handle);
      t.mock.method(handle, 'read', (buffer: Buffer, offset: number, length: number, at: number) => {
        positions.push(at);
        return read(buffer, offset, positions.length === 1 ? 5 : length, at);
      });
      return handle;
    });
    const lines = files.tail('log');
    assert.strictEqual(opening.mock.callCount(), 0);
    const prefix = 'x'.repeat(512 * 1024);
    const suffix = Array.from({ length: 12 }, (_, i) => String(i));
    files.sync.write('log', prefix + '\n' + suffix.join('\n'));
    assert.deepStrictEqual(await Array.fromAsync(lines), suffix.slice(-10));
    assert(positions.length > 0 && positions.every(at => at > prefix.length / 2));
    assert.strictEqual(watchDirectory.mock.callCount(), 0);
    const handle = await opening.mock.calls[0]?.result;
    assert(handle);
    await assert.rejects(handle.stat(), { code: 'EBADF' });
  });

  it('rejects invalid options before watching and propagates file errors', async t => {
    await using files = await createTempFs();
    const { open } = watch(t);
    for (const options of [
      { lines: -1 }, { lines: 1.5 }, { lines: Infinity }, { maxLineBytes: 0 },
      { pollInterval: 0 }, { pollInterval: 2147483648 }
    ]) {
      await assert.rejects(files.tail('absent', { follow: true, ...options }).next(), RangeError);
    }
    await assert.rejects(files.tail('log', { follow: true, signal: AbortSignal.abort() }).next(),
      { name: 'AbortError' });
    assert.strictEqual(open.mock.callCount(), 0);
    await assert.rejects(files.tail('absent').next(), { code: 'ENOENT' });
    await assert.rejects(files.tail('.').next(), { code: 'EISDIR' });
  });

  it('reassembles UTF-8 and CRLF across appends and skips completed history at lines zero', async t => {
    await using files = await createTempFs();
    const { events, open, close } = watch(t);
    const pollInterval = 60000;
    const idle = waiting(t, pollInterval);
    const bytes = Buffer.from('🌍');
    files.sync.mkdir('logs');
    files.sync.write('logs/data', 'history\n');
    files.sync.append('logs/data', bytes.subarray(0, 2));
    const iterator = files.tail('logs/data', {
      lines: 0, follow: true, pollInterval, maxLineBytes: 4, signal: AbortSignal.timeout(3000)
    });
    try {
      const next = iterator.next();
      await idle;
      assert.strictEqual(open.mock.calls[0]?.arguments[0], files.resolve('logs'));
      files.sync.append('logs/data', bytes.subarray(2));
      files.sync.append('logs/data', '\r\n');
      events.emit('change', 'change', null);
      assert.strictEqual((await next).value, '🌍');
    }
    finally {
      await iterator.return?.();
    }
    assert.strictEqual(close.mock.callCount(), 1);
  });

  it('picks up a newly created file and appends even without native notifications', async t => {
    await using files = await createTempFs();
    watch(t);
    const pollInterval = 15;
    const idle = waiting(t, pollInterval);
    const lines = files.tail('data', {
      lines: 0, follow: true, pollInterval, signal: AbortSignal.timeout(3000)
    });
    try {
      const first = lines.next();
      await idle;
      files.sync.write('data', 'created\n');
      assert.strictEqual((await first).value, 'created');
      const next = lines.next();
      files.sync.append('data', 'more\n');
      assert.strictEqual((await next).value, 'more');
    }
    finally {
      await lines.return?.();
    }
  });

  it('detects truncate and rewrite between polls even after a one-byte append', async () => {
    await using files = await createTempFs();
    files.sync.write('log', 'alpha\nbeta');
    const lines = files.tail('log', { follow: true, signal: AbortSignal.timeout(3000) });
    try {
      assert.strictEqual((await lines.next()).value, 'alpha');
      files.sync.append('log', '\n');
      assert.strictEqual((await lines.next()).value, 'beta');
      files.sync.truncate('log');
      files.sync.append('log', 'gamma\nzeta\nnext\n');
      assert.strictEqual((await lines.next()).value, 'gamma');
    }
    finally {
      await lines.return?.();
    }
  });

  it('keeps following through a missing path after a watcher failure', async t => {
    await using files = await createTempFs();
    files.sync.write('log', 'before\nunfinished');
    const { events, close } = watch(t);
    const pollInterval = 15;
    const idle = waiting(t, pollInterval);
    const lines = files.tail('log', {
      follow: true, pollInterval, signal: AbortSignal.timeout(3000)
    });
    try {
      assert.strictEqual((await lines.next()).value, 'before');
      events.emit('error', new Error('watch failed'));
      files.sync.rename('log', 'archive');
      const next = lines.next();
      await idle;
      files.sync.write('log', 'after\n');
      assert.strictEqual((await next).value, 'after');
    }
    finally {
      await lines.return?.();
    }
    assert.strictEqual(close.mock.callCount(), 1);
  });

  it('releases the watcher on abort even while paused at a yield', async t => {
    await using files = await createTempFs();
    files.sync.write('log', 'first\nsecond\n');
    const controller = new AbortController();
    const closed = Promise.withResolvers<void>();
    const { close } = watch(t);
    close.mock.mockImplementation(() => { closed.resolve(); return undefined; });
    const lines = files.tail('log', { follow: true, signal: controller.signal });
    assert.strictEqual((await lines.next()).value, 'first');
    controller.abort();
    await closed.promise;
    await assert.rejects(lines.next(), { name: 'AbortError' });
    assert((await lines.next()).done);
  });

  for (const action of ['return', 'abort'] as const) {
    it('closes a pending next() on ' + action + ' and releases the descriptor', async t => {
      await using files = await createTempFs();
      files.sync.touch('log');
      const { close } = watch(t);
      const opening = t.mock.method(fs.promises, 'open');
      const pollInterval = 60000;
      const idle = waiting(t, pollInterval);
      const controller = new AbortController();
      const lines = files.tail('log', { follow: true, pollInterval, signal: controller.signal });
      const pending = lines.next();
      await idle;
      if (action === 'abort') {
        const reason = Object.assign(new Error('cancelled'), { code: 'ENOENT' });
        controller.abort(reason);
        await assert.rejects(pending, error => error === reason);
      }
      else {
        await lines.return?.();
        assert((await pending).done);
      }
      assert((await lines.next()).done);
      assert.strictEqual(close.mock.callCount(), 1);
      const handle = await opening.mock.calls[0]?.result;
      assert(handle);
      await assert.rejects(handle.stat(), { code: 'EBADF' });
    });
  }

  it('stops watching when the consumer breaks or the line limit is exceeded', async t => {
    await using files = await createTempFs();
    files.sync.write('log', 'one\nsecond');
    const { close } = watch(t);
    const options = { follow: true, maxLineBytes: 3 };
    for await (const line of files.tail('log', options)) {
      assert.strictEqual(line, 'one');
      break;
    }
    assert.strictEqual(close.mock.callCount(), 1);
    await assert.rejects(Array.fromAsync(files.tail('log', options)), {
      name: 'RangeError', lineNumber: 2, path: files.resolve('log')
    });
    assert.strictEqual(close.mock.callCount(), 2);
  });
});

describe('FileSystem.tailJsonLines', () => {
  it('decodes only the selected suffix and accepts a final value without LF in finite mode', async () => {
    await using files = await createTempFs();
    files.sync.write('data', 'malformed\nfalse\nnull\n42');
    assert.deepStrictEqual(await Array.fromAsync(files.tailJsonLines('data', { lines: 2 })), [null, 42]);
    const failure = new Error('decoder failure');
    const data = files.tailJsonLines('data', () => { throw failure; }, { lines: 1 });
    await assert.rejects(data.next(), error => error === failure);
  });

  it('reports syntax and byte limit failures relative to the selected suffix', async () => {
    await using files = await createTempFs();
    files.sync.write('data', '0\ntrue\n"é"\ninvalid');
    const details = { path: files.resolve('data'), lineNumber: 2 };
    await assert.rejects(Array.fromAsync(files.tailJsonLines('data', { lines: 2 })),
      { ...details, name: 'SyntaxError' });
    await assert.rejects(files.tailJsonLines('data', { lines: 2, maxLineBytes: 3 }).next(),
      { ...details, name: 'RangeError', lineNumber: 1 });
  });
});
