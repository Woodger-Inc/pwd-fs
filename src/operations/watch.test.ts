import { strict as assert } from 'node:assert';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, type TestContext } from 'node:test';
import { createTempFs } from '../index';

/** Deliver platform-independent notification sequences without relying on OS coalescing. */
function simulate(t: TestContext) {
  const events = new EventEmitter();
  const close = t.mock.fn(() => events.emit('close'));
  const open = t.mock.method(fs, 'watch', (
    _file: string, _options: unknown, callback: (event: string, name: string | null) => void
  ) => {
    events.on('change', callback);
    return Object.assign(events, { close });
  });
  return { events, close, open };
}

describe('FileSystem.watch', { timeout: 5000 }, () => {
  it('subscribes lazily, reports context paths and flags ambiguous or dropped events', async t => {
    await using root = await createTempFs();
    root.sync.mkdir('nested');
    const { events, close, open } = simulate(t);
    const watcher = root.watch('nested', { maxQueue: 2 });
    assert.strictEqual(open.mock.callCount(), 0);
    const first = watcher.next();
    events.emit('change', 'rename', 'new');
    assert.deepStrictEqual((await first).value, { type: 'change', path: path.join('nested', 'new') });
    events.emit('change', 'change', null);
    assert.deepStrictEqual((await watcher.next()).value, {
      type: 'rescan', path: 'nested', reason: 'unknown'
    });
    for (const file of ['a', 'b', 'c']) events.emit('change', 'change', file);
    assert.deepStrictEqual((await watcher.next()).value, {
      type: 'rescan', path: 'nested', reason: 'overflow'
    });
    const waiting = watcher.next();
    await watcher.return?.();
    assert((await waiting).done);
    assert.strictEqual(close.mock.callCount(), 1);
  });

  it('requests a rescan when a directory reports its own name before a child change', async t => {
    await using root = await createTempFs();
    root.sync.mkdir('nested');
    const { events } = simulate(t);
    const watcher = root.watch('nested');
    try {
      const first = watcher.next();
      events.emit('change', 'rename', 'nested');
      events.emit('change', 'change', 'file');
      assert.deepStrictEqual((await first).value, {
        type: 'rescan', path: 'nested', reason: 'unknown'
      });
      assert.deepStrictEqual((await watcher.next()).value, {
        type: 'change', path: path.join('nested', 'file')
      });
    }
    finally {
      await watcher.return?.();
    }
  });

  it('handles file paths and closes the watcher when iteration stops early', async t => {
    await using root = await createTempFs();
    root.sync.write('file', '');
    const { events, close } = simulate(t);
    const watcher = root.watch('file');
    const first = watcher.next();
    events.emit('change', 'change', 'file');
    assert.deepStrictEqual((await first).value, { type: 'change', path: 'file' });
    events.emit('change', 'change', 'file');
    for await (const event of watcher) {
      assert.strictEqual(event.path, 'file');
      break;
    }
    assert.strictEqual(close.mock.callCount(), 1);
  });

  it('propagates platform failures and rejects pending reads on cancellation', async t => {
    await using root = await createTempFs();
    const { events, open, close } = simulate(t);
    await assert.rejects(root.watch('.', { maxQueue: 0 }).next(), RangeError);
    await assert.rejects(root.watch('.', { signal: AbortSignal.abort() }).next(), { name: 'AbortError' });
    assert.strictEqual(open.mock.callCount(), 0);
    const error = Object.assign(new Error('no access'), { code: 'EACCES' });
    const first = root.watch().next();
    events.emit('error', error);
    await assert.rejects(first, reason => reason === error);
    const controller = new AbortController();
    const watcher = root.watch('.', { signal: controller.signal });
    const waiting = Promise.all([watcher.next(), watcher.next()]);
    controller.abort(error);
    await assert.rejects(waiting, reason => reason === error);
    assert((await watcher.next()).done);
    assert.strictEqual(close.mock.callCount(), 2);
  });

  it('delivers an error between reads once instead of ending silently', async t => {
    await using root = await createTempFs();
    const { events } = simulate(t);
    const watcher = root.watch();
    const pending = watcher.next();
    events.emit('change', 'change', 'file');
    await pending;
    const error = new Error('watch failed');
    events.emit('error', error);
    await assert.rejects(watcher.next(), reason => reason === error);
    assert((await watcher.next()).done);
  });

  it('receives a native change and releases the subscription on return', async () => {
    await using root = await createTempFs();
    root.sync.write('file', 'initial');
    const watcher = root.watch('.', { signal: AbortSignal.timeout(3500) });
    const pending = watcher.next();
    // A native watcher can miss the first write while its subscription starts.
    const change = () => root.sync.write('file', 'x', { flag: 'a' });
    const updates = setInterval(change, 100);
    try {
      change();
      const result = await pending;
      assert(!result.done);
      if (result.value.type === 'change') assert.strictEqual(result.value.path, 'file');
      else assert.strictEqual(result.value.path, '.');
    }
    finally {
      clearInterval(updates);
      await watcher.return?.();
    }
    assert((await watcher.next()).done);
  });
});
