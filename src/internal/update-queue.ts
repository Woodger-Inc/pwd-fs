/**
 * Serialize read-modify-write operations by resolved path within this module.
 * The queue does not coordinate ordinary writes, filesystem aliases or other processes.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { addAbortListener } from 'node:events';

type Waiters = Set<() => void>;

// A synchronous owner cannot yield to a waiter.
const pending = new Map<string, Waiters | null>();
const owner = new AsyncLocalStorage<{ active: boolean }>();

/** A blocking or nested call cannot safely wait for an existing update. */
function busy(file: string) {
  return Object.assign(new Error('An update is already pending: ' + file), {
    code: 'ERR_FS_UPDATE_BUSY', path: file
  });
}

/** Remove a cancelled waiter without releasing the current owner's turn. */
async function wait(waiters: Waiters, signal?: AbortSignal) {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const listener = signal && addAbortListener(signal, () => {
    if (waiters.delete(resolve)) reject(signal.reason);
  });
  waiters.add(resolve);
  try {
    await promise;
  }
  finally {
    listener?.[Symbol.dispose]();
  }
}

/** Transfer ownership in call order even after a failed or cancelled update. */
export async function withUpdate<T>(
  file: string,
  signal: AbortSignal | undefined,
  run: () => Promise<T>
) {
  signal?.throwIfAborted();
  let waiters = pending.get(file);
  if (waiters === null || (waiters && owner.getStore()?.active)) throw busy(file);

  if (waiters) await wait(waiters, signal);
  else {
    waiters = new Set();
    pending.set(file, waiters);
  }

  const scope = { active: true };
  try {
    signal?.throwIfAborted();
    return await owner.run(scope, run);
  }
  finally {
    // Detached work may inherit the scope but no longer owns this path.
    scope.active = false;
    const next = waiters.values().next().value;
    if (next) {
      waiters.delete(next);
      next();
    }
    else pending.delete(file);
  }
}

/** Reject overlapping calls instead of blocking the event loop while waiting. */
export function withUpdateSync<T>(file: string, run: () => T) {
  if (pending.has(file)) throw busy(file);
  const scope = { active: true };
  pending.set(file, null);
  try {
    // Work scheduled here must retain an active outer update after this call returns.
    return owner.getStore()?.active ? run() : owner.run(scope, run);
  }
  finally {
    scope.active = false;
    pending.delete(file);
  }
}
