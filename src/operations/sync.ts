/**
 * Apply only the previewed entries. Publish each changed file through a
 * sibling staging directory. Prune bottom up with non-recursive removal.
 */

import path from 'node:path';
import type { FileSystemAdapter } from '../adapters/adapter';
import { ifPresentSync, ignoreMissing } from '../internal/paths';
import {
  capture, captureSync, checkPreview, plan, stale, syncSettings, type SyncSettings
} from '../internal/sync-plan';
import { entryType, statEntry, statEntrySync } from '../internal/traversal';
import type {
  Directory, SnapshotEntry, SyncChange, SyncOptions, SyncPlan, SyncPlanSync, SyncResult
} from '../types';
import { hash, hashSync } from './content';
import { copyFile, copyFileSync, copyLink, copyLinkSync } from './copy-entry';

type State = ReturnType<typeof captureSync>;

/** Refuse to follow a parent link introduced after the preview. */
function checkParent(file: string, root: string, actual: string) {
  if (path.relative(path.dirname(path.join(root, file)), actual)) throw stale();
}

/** Verify the staged bytes against the source preview before replacing a destination. */
function verifyCopy(expected: SnapshotEntry | undefined, value: string) {
  if (expected?.type === 'file' && expected.hash === value) return;
  if (expected?.type === 'symlink' && expected.target === value) return;
  throw stale();
}

// Publishing other entries can take time. Recheck the bytes or link text of
// a destination about to be replaced or pruned, even after checking the preview.
async function checkExisting(
  io: FileSystemAdapter,
  target: string,
  entry: SnapshotEntry | undefined,
  scan: SyncSettings['scan']
) {
  if (!entry || entryType(await statEntry(io, target, 'preserve')) !== entry.type) throw stale();
  if (entry.type === 'file') verifyCopy(entry, await hash(io, target, scan));
  if (entry.type === 'symlink') verifyCopy(entry, await io.promises.readlink(target));
  scan.signal?.throwIfAborted();
}

/** Check only known entries. A nonempty directory still fails the final rmdir. */
function checkExistingSync(
  io: FileSystemAdapter,
  target: string,
  entry: SnapshotEntry | undefined,
  scan: SyncSettings['scan']
) {
  if (!entry || entryType(statEntrySync(io, target, 'preserve')) !== entry.type) throw stale();
  if (entry.type === 'file') verifyCopy(entry, hashSync(io, target, scan));
  if (entry.type === 'symlink') verifyCopy(entry, io.fs.readlinkSync(target));
  scan.signal?.throwIfAborted();
}

/** An interrupted sync can be resumed by planning again against the actual trees. */
function failed(cause: unknown, applied: SyncChange[]) {
  if (!applied.length) throw cause;
  throw Object.assign(new Error('Directory synchronization stopped after partial changes', { cause }), {
    code: 'ERR_FS_SYNC_INCOMPLETE', applied: Object.freeze(applied)
  });
}

async function apply(
  io: FileSystemAdapter,
  settings: SyncSettings,
  state: State,
  changes: readonly SyncChange[]
): Promise<SyncResult> {
  const { src, dest, scan } = settings;
  const desired = new Map(state.source.entries.map(entry => [entry.path, entry]));
  const existing = new Map(state.target?.entries.map(entry => [entry.path, entry]));
  const applied: SyncChange[] = [];

  async function update(item: SyncChange) {
    const file = path.join(src, item.path);
    const target = path.join(dest, item.path);
    scan.signal?.throwIfAborted();
    if (item.path === '.') {
      await io.promises.mkdir(dest, { recursive: true });
      applied.push(item);
      return;
    }
    checkParent(item.path, state.targetPath, await io.promises.realpath(path.dirname(target)));
    if (item.type === 'remove') {
      await checkExisting(io, target, existing.get(item.path), scan);
      if (item.entryType === 'directory') await io.promises.rmdir(target);
      else await io.promises.unlink(target);
      applied.push(item);
      return;
    }
    if (item.entryType === 'directory') {
      await io.promises.mkdir(target);
      applied.push(item);
      return;
    }
    checkParent(item.path, state.sourcePath, await io.promises.realpath(path.dirname(file)));
    const stats = await statEntry(io, file, 'preserve');
    await using stage = await io.promises.mkdtempDisposable(path.join(path.dirname(target), '.pwd-fs-sync-'));
    const temp = path.join(stage.path, 'entry');
    if (item.entryType === 'symlink') {
      if (!stats.isSymbolicLink()) throw stale();
      await copyLink(io, file, temp);
      verifyCopy(desired.get(item.path), await io.promises.readlink(temp));
    }
    else {
      if (!stats.isFile()) throw stale();
      await copyFile(io, { path: file, stats, depth: 0 }, temp);
      verifyCopy(desired.get(item.path), await hash(io, temp, scan));
    }
    if (item.type === 'update') await checkExisting(io, target, existing.get(item.path), scan);
    if (item.type === 'create' && await io.promises.lstat(target).catch(ignoreMissing)) throw stale();
    scan.signal?.throwIfAborted();
    await io.promises.rename(temp, target);
    applied.push(item);
  }

  try {
    for (const item of changes) {
      await update(item);
    }
  }
  catch (cause) {
    failed(cause, applied);
  }
  return { applied };
}

function applySync(
  io: FileSystemAdapter,
  settings: SyncSettings,
  state: State,
  changes: readonly SyncChange[]
): SyncResult {
  const { src, dest, scan } = settings;
  const desired = new Map(state.source.entries.map(entry => [entry.path, entry]));
  const existing = new Map(state.target?.entries.map(entry => [entry.path, entry]));
  const applied: SyncChange[] = [];

  function update(item: SyncChange) {
    const file = path.join(src, item.path);
    const target = path.join(dest, item.path);
    scan.signal?.throwIfAborted();
    if (item.path === '.') {
      io.fs.mkdirSync(dest, { recursive: true });
      applied.push(item);
      return;
    }
    checkParent(item.path, state.targetPath, io.fs.realpathSync(path.dirname(target)));
    if (item.type === 'remove') {
      checkExistingSync(io, target, existing.get(item.path), scan);
      if (item.entryType === 'directory') io.fs.rmdirSync(target);
      else io.fs.unlinkSync(target);
      applied.push(item);
      return;
    }
    if (item.entryType === 'directory') {
      io.fs.mkdirSync(target);
      applied.push(item);
      return;
    }
    checkParent(item.path, state.sourcePath, io.fs.realpathSync(path.dirname(file)));
    const stats = statEntrySync(io, file, 'preserve');
    using stage = io.fs.mkdtempDisposableSync(path.join(path.dirname(target), '.pwd-fs-sync-'));
    const temp = path.join(stage.path, 'entry');
    if (item.entryType === 'symlink') {
      if (!stats.isSymbolicLink()) throw stale();
      copyLinkSync(io, file, temp);
      verifyCopy(desired.get(item.path), io.fs.readlinkSync(temp));
    }
    else {
      if (!stats.isFile()) throw stale();
      copyFileSync(io, { path: file, stats, depth: 0 }, temp);
      verifyCopy(desired.get(item.path), hashSync(io, temp, scan));
    }
    if (item.type === 'update') checkExistingSync(io, target, existing.get(item.path), scan);
    if (item.type === 'create' && ifPresentSync(() => io.fs.lstatSync(target))) throw stale();
    scan.signal?.throwIfAborted();
    io.fs.renameSync(temp, target);
    applied.push(item);
  }

  try {
    for (const item of changes) {
      update(item);
    }
  }
  catch (cause) {
    failed(cause, applied);
  }
  return { applied };
}

/** Capture the source and destination without creating any directories. */
export async function planChanges(
  io: FileSystemAdapter,
  src: string,
  dest: Directory,
  options: SyncOptions = {}
): Promise<SyncPlan> {
  const settings = syncSettings(io, src, dest, options);
  const state = await capture(io, settings);
  const changes = plan(state, settings.prune);
  let used = false;
  return Object.freeze({
    changes,
    async apply() {
      if (used) throw stale();
      used = true;
      settings.scan.signal?.throwIfAborted();
      checkPreview(state, await capture(io, settings));
      return apply(io, settings, state, changes);
    }
  });
}

/** Bind the blocking preview to copies of the caller's original settings. */
export function planChangesSync(
  io: FileSystemAdapter,
  src: string,
  dest: Directory,
  options: SyncOptions = {}
): SyncPlanSync {
  const settings = syncSettings(io, src, dest, options);
  const state = captureSync(io, settings);
  const changes = plan(state, settings.prune);
  let used = false;
  return Object.freeze({
    changes,
    apply() {
      if (used) throw stale();
      used = true;
      settings.scan.signal?.throwIfAborted();
      checkPreview(state, captureSync(io, settings));
      return applySync(io, settings, state, changes);
    }
  });
}

/** Apply immediately without the second scan needed for a deferred preview. */
export async function syncTo(
  io: FileSystemAdapter,
  src: string,
  dest: Directory,
  options: SyncOptions = {}
) {
  const settings = syncSettings(io, src, dest, options);
  const state = await capture(io, settings);
  return apply(io, settings, state, plan(state, settings.prune));
}

/** Apply the same ordered changes on the calling thread. */
export function syncToSync(
  io: FileSystemAdapter,
  src: string,
  dest: Directory,
  options: SyncOptions = {}
) {
  const settings = syncSettings(io, src, dest, options);
  const state = captureSync(io, settings);
  return applySync(io, settings, state, plan(state, settings.prune));
}
