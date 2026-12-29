/**
 * Treat notifications as hints. Compare complete listings on demand and retain
 * one pending scan even while hashing a tree or waiting for the next reader.
 */

import { addAbortListener } from 'node:events';
import path from 'node:path';
import type { FileSystemAdapter } from '../adapters/adapter';
import { exclusionPatterns } from '../internal/exclude';
import { checkConcurrency } from '../internal/traversal';
import type {
  ChangeWatcher, DirectorySnapshot, SnapshotChange, SnapshotOptions, WatchChangesOptions
} from '../types';
import { comparePaths, diff, snapshot } from './snapshot';
import { watch } from './watch';

type Result = IteratorResult<readonly SnapshotChange[], undefined>;
const done = { done: true, value: undefined } as const;

/** Avoid timer overflow silently turning a long delay into a tight polling loop. */
function checkDelay(name: string, value: number) {
  if (!Number.isInteger(value) || value < 0 || value > 2147483647) {
    throw new RangeError(name + ' must be an integer between 0 and 2147483647 milliseconds');
  }
}

/** A rename or removal can invalidate an entry between readdir and lstat, readlink or open. */
function changedDuringScan(error: unknown, root: string) {
  return error instanceof Error && 'path' in error && error.path !== root && 'code' in error
    && (error.code === 'ENOENT' || error.code === 'ENOTDIR' || error.code === 'EISDIR');
}

/** Preserve snapshot comparison rules while returning paths callers can pass back to this context. */
function changes(pwd: string, before: DirectorySnapshot, after: DirectorySnapshot) {
  const batch = diff(before, after);
  if (pwd === after.root) return batch;
  return batch.map(entry => ({
    type: entry.type,
    path: path.relative(pwd, path.join(after.root, entry.path)) || '.'
  })).sort(comparePaths);
}

/** Start on ready() or the first next(). Only pending readers need a scan timer. */
export function watchChanges(
  io: FileSystemAdapter,
  pwd: string,
  root: string,
  {
    recursive = false, debounce = 100, rescanInterval = 0, maxQueue, signal,
    concurrency = 8, hash = false, exclude
  }: WatchChangesOptions = {}
): ChangeWatcher {
  const stop = new AbortController();
  const settings: SnapshotOptions = { signal: stop.signal, concurrency, hash };
  const readers: PromiseWithResolvers<Result>[] = [];
  let initial: PromiseWithResolvers<void> | undefined;
  let previous: DirectorySnapshot | undefined;
  let subscription: Disposable | undefined;
  let observing: Promise<void> | undefined;
  let scanning: Promise<void> | undefined;
  let timer: NodeJS.Timeout | undefined;
  let scheduledAt = Infinity;
  let quietAt = Infinity;
  let rescanAt = Infinity;
  let pendingError: unknown;

  /** Close the native watcher even between reads. Deliver an idle failure exactly once. */
  function finish(error?: unknown) {
    if (stop.signal.aborted) return;
    stop.abort();
    subscription?.[Symbol.dispose]();
    clearTimeout(timer);
    previous = undefined;
    if (error !== undefined) {
      if (!initial && !readers.length) pendingError = error;
      initial?.reject(error);
      for (const reader of readers.splice(0)) reader.reject(error);
    }
    else {
      initial?.resolve();
      for (const reader of readers.splice(0)) reader.resolve(done);
    }
    initial = undefined;
  }

  /** Restart a disrupted listing once. Never publish a partial tree or hide a missing root. */
  async function capture() {
    try {
      return await snapshot(io, root, settings, undefined, recursive);
    }
    catch (error) {
      stop.signal.throwIfAborted();
      if (!changedDuringScan(error, root)) throw error;
      return snapshot(io, root, settings, undefined, recursive);
    }
  }

  /** Reset the hint before starting I/O so notifications during the scan survive it. */
  function scan() {
    quietAt = Infinity;
    scanning = capture().then(current => {
      if (stop.signal.aborted) return;
      const before = previous;
      previous = current;
      rescanAt = rescanInterval ? performance.now() + rescanInterval : Infinity;
      if (before) {
        const batch = changes(pwd, before, current);
        if (batch.length) readers.shift()?.resolve({ done: false, value: batch });
      }
      else {
        initial?.resolve();
        initial = undefined;
      }
      scanning = undefined;
      schedule();
    }).catch(finish);
  }

  /** A stream of notifications can postpone the quiet period, but never the periodic check. */
  function schedule() {
    if (!previous || scanning || !readers.length) return;
    const due = Math.min(quietAt, rescanAt);
    if (due === Infinity || due === scheduledAt) return;
    clearTimeout(timer);
    scheduledAt = due;
    timer = setTimeout(() => {
      scheduledAt = Infinity;
      scan();
    }, Math.max(0, Math.ceil(due - performance.now())));
  }

  /** A named change, an unknown name and overflow all require the same reconciliation. */
  async function observe() {
    const events = watch(io, pwd, root, {
      recursive, signal: stop.signal, ...(maxQueue !== undefined && { maxQueue })
    });
    while (!(await events.next()).done) {
      if (stop.signal.aborted) return;
      quietAt = debounce ? performance.now() + debounce : 0;
      schedule();
    }
  }

  /** Register before the baseline scan so a change to an already scanned entry wakes us. */
  function start() {
    if (observing) return;
    try {
      signal?.throwIfAborted();
      checkDelay('debounce', debounce);
      checkDelay('rescanInterval', rescanInterval);
      checkConcurrency(concurrency);
      settings.exclude = exclusionPatterns(exclude);
      if (signal) subscription = addAbortListener(signal, () => finish(signal.reason));
      observing = observe().then(() => finish(), finish);
      scan();
    }
    catch (error) {
      finish(error);
    }
  }

  function end<T>(value: T): Promise<T> {
    if (pendingError === undefined) return Promise.resolve(value);
    const reader = Promise.withResolvers<T>();
    reader.reject(pendingError);
    pendingError = undefined;
    return reader.promise;
  }

  return {
    [Symbol.asyncIterator]() { return this; },
    ready() {
      if (stop.signal.aborted) return end(undefined);
      if (previous) return Promise.resolve();
      initial ??= Promise.withResolvers<void>();
      const { promise } = initial;
      start();
      return promise;
    },
    next() {
      if (stop.signal.aborted) return end(done);
      const reader = Promise.withResolvers<Result>();
      readers.push(reader);
      start();
      schedule();
      return reader.promise;
    },
    async return() {
      pendingError = undefined;
      finish();
      await Promise.all([observing, scanning]);
      return done;
    }
  };
}
