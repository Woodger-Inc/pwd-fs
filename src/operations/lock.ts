/**
 * Coordinate cooperating writers by name, independently of the resource's
 * inode. Only a non-recursive mkdir can grant ownership. A unique child
 * distinguishes a lock we acquired from a replacement at the same path.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { FileSystemAdapter } from '../adapters/adapter';
import { isMissing } from '../internal/paths';
import { syncResult } from '../internal/sync-result';
import type { LockOptions, SyncLockOptions } from '../types';

interface Lock {
  io: FileSystemAdapter;
  file: string;
  directory: string;
  marker: string;
}

interface Owner {
  held?: Lock;
}

const owners = new AsyncLocalStorage<readonly Owner[]>();
const privateDirectory = { mode: 0o700 };

/** Include both the resource and its sibling for diagnostics and manual recovery. */
function lockError(lock: Lock, reason: 'BUSY' | 'TIMEOUT' | 'LOST', cause?: unknown) {
  return Object.assign(new Error('Lock ' + reason.toLowerCase() + ': ' + lock.file, { cause }), {
    code: 'ERR_FS_LOCK_' + reason, path: lock.file, lockPath: lock.directory
  });
}

/** Reject self-deadlock without treating detached work as an owner after release. */
function prepare(io: FileSystemAdapter, file: string, action: unknown, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (typeof action !== 'function') throw new TypeError('Expected a lock callback');
  const directory = file + '.lock';
  const marker = path.join(directory, 'owner-' + process.pid + '-' + randomUUID());
  const lock = { io, file, directory, marker };
  if (owners.getStore()?.some(({ held }) => held?.io === io && held.file === file)) {
    throw lockError(lock, 'BUSY');
  }
  return lock;
}

/** Only an existing lock name is contention. Permissions and missing parents fail immediately. */
function occupied(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 'EEXIST';
}

/** Bound retries by a monotonic deadline. The deadline never limits the callback itself. */
async function acquire(lock: Lock, { parents, timeout = 5000, retryInterval = 50, signal }: LockOptions) {
  if (!Number.isSafeInteger(timeout) || timeout < 0) {
    throw new RangeError('timeout must be a non-negative safe integer in milliseconds');
  }
  if (!Number.isInteger(retryInterval) || retryInterval < 1 || retryInterval > 2147483647) {
    throw new RangeError('retryInterval must be an integer between 1 and 2147483647 milliseconds');
  }
  const fs = lock.io.promises;
  if (parents) await fs.mkdir(path.dirname(lock.directory), { recursive: true });
  const deadline = performance.now() + timeout;
  for (;;) {
    signal?.throwIfAborted();
    try {
      await fs.mkdir(lock.directory, privateDirectory);
      return;
    }
    catch (cause) {
      if (!occupied(cause)) throw cause;
      signal?.throwIfAborted();
      if (timeout === 0) throw lockError(lock, 'BUSY', cause);
      const remaining = deadline - performance.now();
      if (remaining <= 0) throw lockError(lock, 'TIMEOUT', cause);
      try {
        await delay(Math.min(retryInterval, Math.ceil(remaining)), undefined, { signal });
      }
      catch (error) {
        signal?.throwIfAborted();
        throw error;
      }
      signal?.throwIfAborted();
      if (performance.now() >= deadline) throw lockError(lock, 'TIMEOUT', cause);
    }
  }
}

/** A missing marker means another owner may already be using the directory. */
function releaseFailure(lock: Lock, cause: unknown): never {
  if (isMissing(cause)) throw lockError(lock, 'LOST', cause);
  throw cause;
}

/** Release only our own marker. Never recursively delete a lock or follow a replacement symlink. */
async function release(lock: Lock, marked: boolean) {
  const fs = lock.io.promises;
  try {
    if (!(await fs.lstat(lock.directory)).isDirectory()) throw lockError(lock, 'LOST');
    if (marked) await fs.rmdir(lock.marker);
    await fs.rmdir(lock.directory);
  }
  catch (cause) {
    releaseFailure(lock, cause);
  }
}

/** Detached tasks may inherit this scope. Drop the volume reference and skip expired owners. */
function guardLock(lock: Lock) {
  const owner: Owner = { held: lock };
  const scope = owners.getStore()?.filter(ancestor => ancestor.held) ?? [];
  scope.push(owner);
  return {
    scope,
    marked: false,
    [Symbol.asyncDispose]() {
      delete owner.held;
      return release(lock, this.marked);
    },
    [Symbol.dispose]() {
      delete owner.held;
      releaseSync(lock, this.marked);
    }
  };
}

/** Keep the lock across every await, including arbitrary thenables returned by the callback. */
export async function withLock<T>(
  io: FileSystemAdapter,
  file: string,
  action: () => T,
  options: LockOptions = {}
): Promise<Awaited<T>> {
  const { signal } = options;
  const lock = prepare(io, file, action, signal);
  await acquire(lock, options);
  await using guard = guardLock(lock);
  await io.promises.mkdir(lock.marker, privateDirectory);
  guard.marked = true;
  signal?.throwIfAborted();
  return await owners.run(guard.scope, action);
}

/** Mirror async cleanup even if creation of the private marker failed. */
function releaseSync(lock: Lock, marked: boolean) {
  const fs = lock.io.fs;
  try {
    if (!fs.lstatSync(lock.directory).isDirectory()) throw lockError(lock, 'LOST');
    if (marked) fs.rmdirSync(lock.marker);
    fs.rmdirSync(lock.directory);
  }
  catch (cause) {
    releaseFailure(lock, cause);
  }
}

/** The event loop cannot run a pending owner's callback while a synchronous caller waits. */
export function withLockSync<T>(
  io: FileSystemAdapter,
  file: string,
  action: () => T,
  { parents, signal }: SyncLockOptions = {}
): T {
  const lock = prepare(io, file, action, signal);
  if (parents) io.fs.mkdirSync(path.dirname(lock.directory), { recursive: true });
  try {
    io.fs.mkdirSync(lock.directory, privateDirectory);
  }
  catch (cause) {
    if (occupied(cause)) throw lockError(lock, 'BUSY', cause);
    throw cause;
  }
  using guard = guardLock(lock);
  io.fs.mkdirSync(lock.marker, privateDirectory);
  guard.marked = true;
  signal?.throwIfAborted();
  return syncResult(owners.run(guard.scope, action), 'lock callback');
}
