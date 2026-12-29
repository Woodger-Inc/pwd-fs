/**
 * Revalidate all selected files before making changes. Stage a hard link on
 * the destination volume and compare its bytes again before each rename.
 */

import path from 'node:path';
import type { FileSystemAdapter } from '../adapters/adapter';
import {
  checkFailure, checkFile, incomplete, prepareDeduplication, selectFiles,
  type DeduplicationFile, type DeduplicationState
} from '../internal/deduplication-plan';
import { stale } from '../internal/sync-plan';
import type {
  DeduplicationChange, DeduplicationOptions, DeduplicationPlan, DeduplicationPlanSync
} from '../types';
import { equals, equalsSync, hash, hashSync } from './content';
import { findDuplicates, findDuplicatesSync } from './find-duplicates';

/** Reject a redirected parent before inspecting the final entry without following it. */
async function inspect(io: FileSystemAdapter, entry: DeduplicationFile, links = 1n) {
  try {
    const parent = await io.promises.realpath(path.dirname(entry.file));
    if (path.relative(entry.parent, parent)) throw stale();
    checkFile(entry, await io.promises.lstat(entry.file, { bigint: true }), links);
  }
  catch (cause) {
    checkFailure(cause);
  }
}

/** Keep path and identity checks identical for the blocking API. */
function inspectSync(io: FileSystemAdapter, entry: DeduplicationFile, links = 1n) {
  try {
    const parent = io.fs.realpathSync(path.dirname(entry.file));
    if (path.relative(entry.parent, parent)) throw stale();
    checkFile(entry, io.fs.lstatSync(entry.file, { bigint: true }), links);
  }
  catch (cause) {
    checkFailure(cause);
  }
}

async function apply(io: FileSystemAdapter, state: DeduplicationState, signal?: AbortSignal) {
  state.begin();
  signal?.throwIfAborted();
  const read = signal ? { signal } : {};
  for (const entry of state.selected) {
    await inspect(io, entry);
    if (await hash(io, entry.file, read) !== entry.digest) throw stale();
  }

  const applied: DeduplicationChange[] = [];
  try {
    for (const { change, source, destination, links } of state.steps) {
      signal?.throwIfAborted();
      await inspect(io, source, links);
      await inspect(io, destination);
      const parent = io.boundary ? path.dirname(destination.file) : destination.parent;
      const prefix = path.join(parent, '.pwd-fs-dedup-');
      await using stage = await io.promises.mkdtempDisposable(prefix);
      const temporary = path.join(stage.path, 'entry');
      signal?.throwIfAborted();
      await io.promises.link(source.file, temporary);
      checkFile(source, await io.promises.lstat(temporary, { bigint: true }), links + 1n);
      if (!await equals(io, temporary, destination.file, read)) throw stale();
      await inspect(io, source, links + 1n);
      await inspect(io, destination);
      checkFile(source, await io.promises.lstat(temporary, { bigint: true }), links + 1n);
      signal?.throwIfAborted();
      await io.promises.rename(temporary, destination.file);
      applied.push(change);
    }
  }
  catch (cause) {
    incomplete(applied, cause);
  }
  return { applied: state.changes };
}

function applySync(io: FileSystemAdapter, state: DeduplicationState, signal?: AbortSignal) {
  state.begin();
  signal?.throwIfAborted();
  const read = signal ? { signal } : {};
  for (const entry of state.selected) {
    inspectSync(io, entry);
    if (hashSync(io, entry.file, read) !== entry.digest) throw stale();
  }

  const applied: DeduplicationChange[] = [];
  try {
    for (const { change, source, destination, links } of state.steps) {
      signal?.throwIfAborted();
      inspectSync(io, source, links);
      inspectSync(io, destination);
      const parent = io.boundary ? path.dirname(destination.file) : destination.parent;
      using stage = io.fs.mkdtempDisposableSync(path.join(parent, '.pwd-fs-dedup-'));
      const temporary = path.join(stage.path, 'entry');
      signal?.throwIfAborted();
      io.fs.linkSync(source.file, temporary);
      checkFile(source, io.fs.lstatSync(temporary, { bigint: true }), links + 1n);
      if (!equalsSync(io, temporary, destination.file, read)) throw stale();
      inspectSync(io, source, links + 1n);
      inspectSync(io, destination);
      checkFile(source, io.fs.lstatSync(temporary, { bigint: true }), links + 1n);
      signal?.throwIfAborted();
      io.fs.renameSync(temporary, destination.file);
      applied.push(change);
    }
  }
  catch (cause) {
    incomplete(applied, cause);
  }
  return { applied: state.changes };
}

/** Keep absolute paths and statistics private. Only the frozen changes are public. */
export async function planDeduplication(
  io: FileSystemAdapter, pwd: string, root: string, options: DeduplicationOptions
): Promise<DeduplicationPlan> {
  const { selection, files, signal } = selectFiles(options);
  const groups = await findDuplicates(io, pwd, root, options, selection);
  const state = prepareDeduplication(groups, files, root, await io.promises.realpath(root));
  signal?.throwIfAborted();
  return Object.freeze({
    changes: state.changes, reclaimableBytes: state.reclaimableBytes,
    apply: () => apply(io, state, signal)
  });
}

/** Preview without mutating the volume, then apply serially on the calling thread. */
export function planDeduplicationSync(
  io: FileSystemAdapter, pwd: string, root: string, options: DeduplicationOptions
): DeduplicationPlanSync {
  const { selection, files, signal } = selectFiles(options);
  const groups = findDuplicatesSync(io, pwd, root, options, selection);
  const state = prepareDeduplication(groups, files, root, io.fs.realpathSync(root));
  signal?.throwIfAborted();
  return Object.freeze({
    changes: state.changes, reclaimableBytes: state.reclaimableBytes,
    apply: () => applySync(io, state, signal)
  });
}
