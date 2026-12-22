/**
 * A batch records once and publishes serially through the original context.
 * Recheck the full input before starting, then watch for intervening changes
 * to later operations without treating our own earlier writes as conflicts.
 */

import { isDeepStrictEqual } from 'node:util';
import type { FileSystemAdapter } from '../adapters/adapter';
import { preview } from '../internal/batch-plan';
import { captureBatch, captureBatchSync, scopeOf, type Tree } from '../internal/batch-state';
import { recorder, type Step } from '../internal/batch-steps';
import { stale } from '../internal/sync-plan';
import { syncResult } from '../internal/sync-result';
import type {
  BatchChange, BatchOptions, BatchPlan, BatchPlanSync, FileSystem, FileSystemSync
} from '../types';

/** Never grant overwrite permission for a destination that was absent in the preview. */
function execute(
  files: FileSystem | FileSystemSync,
  step: Step,
  change: BatchChange,
  options: BatchOptions
) {
  options.signal?.throwIfAborted();
  const file = step.path;
  const overwrite = change.effect === 'replace';
  switch (step.type) {
    case 'mkdir':
      return files.mkdir(file, step.umask === undefined ? {} : { umask: step.umask });
    case 'write':
    case 'writeJson':
      return files.write(file, step.bytes, {
        ...options, atomic: true, parents: step.parents,
        ...(step.mode !== undefined && { mode: step.mode })
      });
    case 'copyInto':
    case 'copyTo':
      return files.copyTo(step.source, file, {
        ...options, overwrite, parents: step.parents,
        ...(step.umask !== undefined && { umask: step.umask })
      });
    case 'move':
      return files.move(step.source, file, { ...options, overwrite, parents: step.parents });
    case 'remove':
      return files.remove(file, { ...options, recursive: step.recursive });
    case 'emptyDir':
      return files.emptyDir(file, options);
  }
}

/** A plan is spent as soon as apply starts, including a stale or cancelled attempt. */
function prepare(
  pwd: string,
  initial: { base: string; tree: Tree },
  steps: readonly Step[],
  options: BatchOptions
) {
  const { pending, changes } = preview(pwd, initial.tree, steps, options);
  let used = false;
  function begin() {
    if (used) throw stale();
    used = true;
    options.signal?.throwIfAborted();
  }
  function check(now: typeof initial, expected = initial.tree) {
    options.signal?.throwIfAborted();
    if (initial.base !== now.base || !isDeepStrictEqual(expected, now.tree)) throw stale();
  }
  function failed(cause: unknown, index: number): never {
    if (!index) throw cause;
    throw Object.assign(new Error('Batch stopped after partial changes', { cause }), {
      code: 'ERR_FS_BATCH_INCOMPLETE',
      applied: Object.freeze(changes.slice(0, index)),
      failed: changes[index]
    });
  }
  return { pending, changes, begin, check, failed };
}

export async function batch(
  io: FileSystemAdapter,
  files: FileSystem,
  build: Parameters<FileSystem['batch']>[0],
  { signal }: BatchOptions = {}
): Promise<BatchPlan> {
  const { pwd } = files;
  const recording = recorder(io, pwd, signal);
  try {
    const result = build(recording.batch);
    if (result !== undefined) await result;
  }
  finally {
    recording.close();
  }

  const options = signal ? { signal } : {};
  const scope = scopeOf(pwd, recording.steps);
  const initial = await captureBatch(io, pwd, scope, options);
  const plan = prepare(pwd, initial, recording.steps, options);
  return Object.freeze({
    changes: plan.changes,
    async apply() {
      plan.begin();
      plan.check(await captureBatch(io, pwd, scope, options));
      for (const [index, item] of plan.pending.entries()) {
        try {
          if (index) plan.check(await captureBatch(io, pwd, item.scope, options), item.before);
          await execute(files, item.step, item.change, options);
        }
        catch (cause) {
          plan.failed(cause, index);
        }
      }
      return { applied: plan.changes };
    }
  });
}

export function batchSync(
  io: FileSystemAdapter,
  files: FileSystemSync,
  build: Parameters<FileSystemSync['batch']>[0],
  { signal }: BatchOptions = {}
): BatchPlanSync {
  const { pwd } = files;
  const recording = recorder(io, pwd, signal);
  try {
    syncResult(build(recording.batch), 'batch callback');
  }
  finally {
    recording.close();
  }

  const options = signal ? { signal } : {};
  const scope = scopeOf(pwd, recording.steps);
  const initial = captureBatchSync(io, pwd, scope, options);
  const plan = prepare(pwd, initial, recording.steps, options);
  return Object.freeze({
    changes: plan.changes,
    apply() {
      plan.begin();
      plan.check(captureBatchSync(io, pwd, scope, options));
      for (const [index, item] of plan.pending.entries()) {
        try {
          if (index) plan.check(captureBatchSync(io, pwd, item.scope, options), item.before);
          void syncResult(execute(files, item.step, item.change, options), 'batch operation');
        }
        catch (cause) {
          plan.failed(cause, index);
        }
      }
      return { applied: plan.changes };
    }
  });
}
