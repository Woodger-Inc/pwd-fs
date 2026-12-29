import { strict as assert } from 'node:assert';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createFs, createTempFs, type ChangeWatcher, type WatchChangesOptions } from '../index';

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
  it('checks each directory once per restricted subscription and skips regular file lookups', async t => {
    await using base = await createTempFs();
    base.sync.write('project/data/file', 'data', { parents: true });
    base.sync.symlink('project/data', 'project/alias');
    const { open } = simulate(t);
    const stat = t.mock.method(fs, 'lstatSync');
    const list = t.mock.method(fs, 'readdirSync');
    const project = createFs(base.resolve('project'), { restricted: true });
    const watcher = project.watch('.', { recursive: true });
    const first = watcher.next();
    try {
      assert.strictEqual(open.mock.callCount(), 1);
      assert.strictEqual(list.mock.callCount(), 2);
      assert(!stat.mock.calls.some(call => path.basename(String(call.arguments[0])) === 'file'));
    }
    finally {
      await watcher.return?.();
      await first;
    }

    base.sync.mkdir('outside');
    base.sync.symlink('outside', 'project/data/outside');
    await assert.rejects(project.watch('.', { recursive: true }).next(), { code: 'ERR_FS_OUTSIDE_ROOT' });
    assert.strictEqual(open.mock.callCount(), 1);
  });

  it('rejects cycles through directory links before registering a restricted watcher', async t => {
    await using base = await createTempFs();
    base.sync.mkdir('nested');
    base.sync.symlink('.', 'nested/parent');
    const { open } = simulate(t);
    const project = createFs(base.pwd, { restricted: true });
    await assert.rejects(project.watch('.', { recursive: true }).next(), { code: 'ELOOP' });
    assert.strictEqual(open.mock.callCount(), 0);
  });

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

describe('FileSystem.watchChanges', { timeout: 5000 }, () => {
  it('coalesces an overflow into one sorted batch with context paths and exclusions', async t => {
    await using files = await createTempFs();
    const src = files.sync.at('src');
    src.mkdir('nested');
    src.mkdir('ignored');
    src.write('removed', 'old');
    src.write('type', 'was a file');
    src.write('nested/edited', 'a');
    src.utimes('nested/edited', 10, 10);
    const { events, open, close } = simulate(t);
    const options: WatchChangesOptions = {
      recursive: true, debounce: 10, hash: true, exclude: ['ignored'], maxQueue: 1
    };
    const watcher: ChangeWatcher = files.watchChanges('src', options);
    assert.strictEqual(open.mock.callCount(), 0);
    await Promise.all([watcher.ready(), watcher.ready()]);
    assert.strictEqual(open.mock.callCount(), 1);
    const pending = watcher.next();
    src.write('ignored/hidden', 'skip');
    src.write('added', 'new');
    src.write('nested/edited', 'b');
    src.utimes('nested/edited', 10, 10);
    src.remove('removed');
    src.remove('type');
    src.mkdir('type');
    for (const item of ['added', null, 'type', 'type']) events.emit('change', 'rename', item);
    assert.deepStrictEqual((await pending).value, [
      { type: 'added', path: path.join('src', 'added') },
      { type: 'modified', path: path.join('src', 'nested', 'edited') },
      { type: 'removed', path: path.join('src', 'removed') },
      { type: 'typeChanged', path: path.join('src', 'type') }
    ]);
    await watcher.return();
    assert.strictEqual(close.mock.callCount(), 1);
  });

  it('keeps notifications received during the initial scan and subsequent scans', async t => {
    await using files = await createTempFs();
    const { events } = simulate(t);
    const readdir = fs.promises.readdir;
    let scans = 0;
    t.mock.method(fs.promises, 'readdir', async (dir: string) => {
      const entries = await readdir(dir);
      scans++;
      if (scans <= 2) {
        const file = 'file' + scans;
        files.sync.touch(file);
        events.emit('change', 'rename', file);
      }
      return entries;
    });
    const watcher = files.watchChanges('.', { debounce: 0 });
    const first = watcher.next();
    const second = watcher.next();
    assert.deepStrictEqual((await first).value, [{ type: 'added', path: 'file1' }]);
    assert.deepStrictEqual((await second).value, [{ type: 'added', path: 'file2' }]);
    assert.strictEqual(scans, 3);
    await watcher.return();
  });

  it('starts the quiet period again on the last notification in a burst', async t => {
    await using files = await createTempFs();
    const { events } = simulate(t);
    const watcher = files.watchChanges('.', { debounce: 100 });
    await watcher.ready();
    const lookups = t.mock.method(fs.promises, 'lstat');
    let now = 0;
    t.mock.method(performance, 'now', () => now);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    function advance(ms: number) {
      now += ms;
      t.mock.timers.tick(ms);
    }
    try {
      const pending = watcher.next();
      files.sync.write('file', 'first');
      events.emit('change', 'rename', 'file');
      await setImmediate();
      advance(70);
      files.sync.write('file', 'final');
      events.emit('change', 'change', 'file');
      await setImmediate();
      advance(99);
      assert.strictEqual(lookups.mock.callCount(), 0);
      advance(1);
      assert.deepStrictEqual((await pending).value, [{ type: 'added', path: 'file' }]);
    }
    finally {
      await watcher.return();
    }
  });

  it('scans only immediate children and skips batches without a net change', async t => {
    await using files = await createTempFs();
    files.sync.mkdir('nested');
    const { events } = simulate(t);
    const readdir = fs.promises.readdir;
    const scanned = Promise.withResolvers<void>();
    let scans = 0;
    t.mock.method(fs.promises, 'readdir', async (dir: string) => {
      assert.strictEqual(dir, files.pwd);
      const entries = await readdir(dir);
      if (++scans === 2) scanned.resolve();
      return entries;
    });
    const watcher = files.watchChanges('.', { debounce: 0 });
    await watcher.ready();
    const pending = watcher.next();
    files.sync.write('nested/ignored', 'hi');
    events.emit('change', 'change', 'nested');
    await scanned.promise;
    files.sync.write('visible', 'hi');
    events.emit('change', 'rename', null);
    assert.deepStrictEqual((await pending).value, [{ type: 'added', path: 'visible' }]);
    await watcher.return();
  });

  it('recovers missed notifications with periodic checks even when the consumer pauses', async t => {
    await using files = await createTempFs();
    const { events } = simulate(t);
    const watcher = files.watchChanges('.', { debounce: 60000, rescanInterval: 15 });
    await watcher.ready();
    const first = watcher.next();
    files.sync.touch('a');
    assert.deepStrictEqual((await first).value, [{ type: 'added', path: 'a' }]);
    files.sync.rename('a', 'b');
    events.emit('change', 'rename', 'a');
    await setImmediate();
    assert.deepStrictEqual((await watcher.next()).value, [
      { type: 'removed', path: 'a' }, { type: 'added', path: 'b' }
    ]);
    await watcher.return();
  });

  it('retries a listing if a child vanishes before its metadata can be read', async t => {
    await using files = await createTempFs();
    const { events } = simulate(t);
    const watcher = files.watchChanges('.', { debounce: 0 });
    await watcher.ready();
    const readdir = fs.promises.readdir;
    t.mock.method(fs.promises, 'readdir', async (dir: string) => {
      const entries = await readdir(dir);
      files.sync.remove('transient');
      return entries;
    }, { times: 1 });
    files.sync.touch('transient');
    files.sync.touch('kept');
    events.emit('change', 'rename', 'transient');
    assert.deepStrictEqual((await watcher.next()).value, [{ type: 'added', path: 'kept' }]);
    await watcher.return();
  });

  it('validates the subscription lazily and rejects files and symlinks as roots', async t => {
    await using files = await createTempFs();
    files.sync.touch('file');
    files.sync.mkdir('dir');
    files.sync.symlink('dir', 'link');
    const { open, close } = simulate(t);
    const invalid = [
      { debounce: -1 }, { debounce: 0.5 }, { rescanInterval: 2147483648 },
      { rescanInterval: NaN }, { concurrency: 0 }, { maxQueue: 0 }
    ];
    for (const options of invalid) {
      await assert.rejects(files.watchChanges('.', options).next(), RangeError);
    }
    const cancelled = files.watchChanges('.', { signal: AbortSignal.abort() });
    await assert.rejects(cancelled.ready(), { name: 'AbortError' });
    const unused = files.watchChanges();
    await unused.return();
    assert((await unused.next()).done);
    assert.strictEqual(open.mock.callCount(), 0);
    for (const file of ['file', 'link']) {
      await assert.rejects(files.watchChanges(file).ready(), { code: 'ENOTDIR' });
    }
    await assert.rejects(files.watchChanges('missing').next(), { code: 'ENOENT' });
    assert.strictEqual(close.mock.callCount(), 3);
  });

  it('cancels a pending debounce and all queued reads with the original reason', async t => {
    await using files = await createTempFs();
    const { events, close } = simulate(t);
    const controller = new AbortController();
    const watcher = files.watchChanges('.', { debounce: 60000, signal: controller.signal });
    await watcher.ready();
    const waiting = [watcher.next(), watcher.next()];
    events.emit('change', 'rename', 'a');
    await setImmediate();
    const reason = Object.assign(new Error('cancelled'), { code: 'ENOENT' });
    controller.abort(reason);
    await Promise.all(waiting.map(read => assert.rejects(read, error => error === reason)));
    assert((await watcher.next()).done);
    assert.strictEqual(close.mock.callCount(), 1);
  });

  it('closes on a native error between reads and reports it once', async t => {
    await using files = await createTempFs();
    const { events, close } = simulate(t);
    const watcher = files.watchChanges();
    await watcher.ready();
    const failure = new Error('watch failed');
    events.emit('error', failure);
    await setImmediate();
    await assert.rejects(watcher.next(), error => error === failure);
    assert((await watcher.next()).done);
    assert.strictEqual(close.mock.callCount(), 1);
  });

  it('propagates scan errors without emitting a partial diff or continuing to poll', async t => {
    await using files = await createTempFs();
    const { close } = simulate(t);
    const watcher = files.watchChanges('.', { rescanInterval: 5 });
    await watcher.ready();
    const failure = Object.assign(new Error('no access'), { code: 'EACCES' });
    t.mock.method(fs.promises, 'readdir', async () => { throw failure; }, { times: 1 });
    await assert.rejects(watcher.next(), error => error === failure);
    assert((await watcher.next()).done);
    assert.strictEqual(close.mock.callCount(), 1);
  });

  it('closes pending reads on return and waits for in-flight directory I/O', async t => {
    await using files = await createTempFs();
    const { events, close } = simulate(t);
    const watcher = files.watchChanges('.', { debounce: 0 });
    await watcher.ready();
    const entered = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<string[]>();
    t.mock.method(fs.promises, 'readdir', () => {
      entered.resolve();
      return finish.promise;
    }, { times: 1 });
    const pending = watcher.next();
    events.emit('change', 'rename', null);
    await entered.promise;
    let settled = false;
    const closing = watcher.return().then(() => { settled = true; });
    try {
      assert((await pending).done);
      await setImmediate();
      assert.strictEqual(settled, false);
      assert.strictEqual(close.mock.callCount(), 1);
    }
    finally {
      finish.resolve([]);
      await closing;
    }
    assert((await watcher.next()).done);
  });
});
