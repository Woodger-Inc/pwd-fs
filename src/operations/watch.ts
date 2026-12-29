/**
 * Adapt a native watcher to a bounded async iterator. Node can report a
 * single name for creation, deletion or rename. Never invent a second path.
 */

import { addAbortListener } from 'node:events';
import type fs from 'node:fs';
import path from 'node:path';
import type { FileSystemAdapter } from '../adapters/adapter';
import { contains, ifPresentSync } from '../internal/paths';
import { descend } from '../internal/traversal';
import type { WatchEvent, WatchOptions } from '../types';

type Result = IteratorResult<WatchEvent, undefined>;
interface Reader {
  resolve(result: Result): void;
  reject(error: unknown): void;
}

/** Check links before native registration. Retain completed directories only for this scan. */
function checkWatchTree(io: FileSystemAdapter, root: string, signal?: AbortSignal) {
  const checked = new Set<string>();

  function visit(file: string, parents: readonly fs.BigIntStats[]) {
    signal?.throwIfAborted();
    const stats = ifPresentSync(() => io.fs.statSync(file, { bigint: true }));
    if (!stats?.isDirectory()) return;

    // Check each link via the restricted adapter, even when its target was visited earlier.
    const key = stats.dev.toString() + ':' + stats.ino.toString();
    if (checked.has(key)) return;
    const ancestors = descend({ path: file, depth: parents.length, stats }, parents);
    const entries = ifPresentSync(() => io.fs.readdirSync(file, { withFileTypes: true }));
    if (!entries) return;
    for (const entry of entries) {
      if (entry.isDirectory() || entry.isSymbolicLink()) visit(path.join(file, entry.name), ancestors);
    }
    signal?.throwIfAborted();
    checked.add(key);
  }

  visit(root, []);
}

/** Subscribe on the first next() and let return() close even an outstanding next(). */
export function watch(
  io: FileSystemAdapter,
  pwd: string,
  root: string,
  { recursive = false, maxQueue = 2048, signal }: WatchOptions = {}
): AsyncIterableIterator<WatchEvent> {
  const base = path.relative(pwd, root) || '.';
  const sameNamedChild = path.relative(pwd, path.join(root, path.basename(root))) || '.';
  const events: WatchEvent[] = [];
  const readers: Reader[] = [];
  const done: Result = { done: true, value: undefined };
  let watcher: fs.FSWatcher | undefined;
  let subscription: Disposable | undefined;
  let directory: boolean | undefined;
  let closed = false;
  let pendingError: unknown;

  /** Drain all pending reads and remove the signal listener on every exit. */
  function finish(error?: unknown) {
    if (closed) return;
    closed = true;
    subscription?.[Symbol.dispose]();
    watcher?.close();
    events.length = 0;
    if (!readers.length) pendingError = error;
    for (const reader of readers.splice(0)) {
      if (error !== undefined) reader.reject(error);
      else reader.resolve(done);
    }
  }

  /** A native basename can refer to the watched directory itself or to a same-named child. */
  function classify(event: WatchEvent, isDirectory: boolean): WatchEvent {
    if (event.type === 'rescan') return event;
    if (!isDirectory) return { type: 'change', path: base };
    if (event.path === base || event.path === sameNamedChild) {
      return { type: 'rescan', path: base, reason: 'unknown' };
    }
    return event;
  }

  /** Wait for the file/directory classification without delaying native registration. */
  function drain() {
    if (directory === undefined) return;
    while (events.length && readers.length) {
      const value = classify(events.shift()!, directory);
      readers.shift()!.resolve({ done: false, value });
    }
  }

  /** Replace unreliable history with one explicit request for reconciliation. */
  function receive(_event: fs.WatchEventType, name: string | null) {
    if (closed) return;
    const file = name ? path.resolve(root, name) : undefined;
    if (events.length >= maxQueue) {
      events.length = 0;
      events.push({ type: 'rescan', path: base, reason: 'overflow' });
    }
    else if (!file || !contains(root, file)) {
      events.push({ type: 'rescan', path: base, reason: 'unknown' });
    }
    else {
      events.push({ type: 'change', path: path.relative(pwd, file) || '.' });
    }
    drain();
  }

  /** Open only after a consumer requests data, with a rejection path already attached. */
  function start() {
    signal?.throwIfAborted();
    if (!Number.isSafeInteger(maxQueue) || maxQueue < 1) {
      throw new RangeError('maxQueue must be a positive safe integer');
    }
    // Native recursive watchers can subscribe to a link's target. Keep registration
    // synchronous so watchChanges can take its baseline immediately afterwards.
    if (recursive && io.boundary) checkWatchTree(io, root, signal);
    watcher = io.fs.watch(root, { recursive }, receive);
    watcher.once('error', finish);
    watcher.once('close', () => finish());
    if (signal) subscription = addAbortListener(signal, () => finish(signal.reason));
    void io.promises.stat(root).then(stats => {
      directory = stats.isDirectory();
      drain();
    }, finish);
  }

  return {
    [Symbol.asyncIterator]() { return this; },
    next() {
      const reader = Promise.withResolvers<Result>();
      // A native error may arrive while the consumer is processing the previous event.
      if (closed) {
        if (pendingError !== undefined) reader.reject(pendingError);
        else reader.resolve(done);
        pendingError = undefined;
        return reader.promise;
      }
      readers.push(reader);
      try {
        if (!watcher) start();
        drain();
      }
      catch (error) {
        finish(error);
      }
      return reader.promise;
    },
    return() {
      pendingError = undefined;
      finish();
      return Promise.resolve(done);
    }
  };
}
