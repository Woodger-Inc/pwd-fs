/**
 * Apply only the previewed entries. Publish each changed file through a
 * sibling staging directory. Prune bottom up with non-recursive removal.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { ifPresentSync, ignoreMissing } from '../internal/paths';
import {
  capture, captureSync, checkPreview, plan, stale, syncSettings, type SyncSettings
} from '../internal/sync-plan';
import { statEntry, statEntrySync } from '../internal/traversal';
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

/** An interrupted sync can be resumed by planning again against the actual trees. */
function failed(cause: unknown, applied: SyncChange[]) {
  if (!applied.length) throw cause;
  throw Object.assign(new Error('Directory synchronization stopped after partial changes', { cause }), {
    code: 'ERR_FS_SYNC_INCOMPLETE', applied: Object.freeze(applied)
  });
}

async function apply(settings: SyncSettings, state: State, changes: readonly SyncChange[]): Promise<SyncResult> {
  const { src, dest, scan } = settings;
  const desired = new Map(state.source.entries.map(entry => [entry.path, entry]));
  const applied: SyncChange[] = [];

  async function update(item: SyncChange) {
    const file = path.join(src, item.path);
    const target = path.join(dest, item.path);
    scan.signal?.throwIfAborted();
    if (item.path === '.') {
      await fsp.mkdir(dest, { recursive: true });
      return;
    }
    checkParent(item.path, state.targetPath, await fsp.realpath(path.dirname(target)));
    if (item.type === 'remove') {
      if (item.entryType === 'directory') await fsp.rmdir(target);
      else await fsp.unlink(target);
      return;
    }
    if (item.entryType === 'directory') {
      await fsp.mkdir(target);
      return;
    }
    checkParent(item.path, state.sourcePath, await fsp.realpath(path.dirname(file)));
    const stats = await statEntry(file, 'preserve');
    await using stage = await fsp.mkdtempDisposable(path.join(path.dirname(target), '.pwd-fs-sync-'));
    const temp = path.join(stage.path, 'entry');
    if (item.entryType === 'symlink') {
      if (!stats.isSymbolicLink()) throw stale();
      await copyLink(file, temp);
      verifyCopy(desired.get(item.path), await fsp.readlink(temp));
    }
    else {
      if (!stats.isFile()) throw stale();
      await copyFile({ path: file, stats, depth: 0 }, temp);
      verifyCopy(desired.get(item.path), await hash(temp, scan));
    }
    if (item.type === 'create' && await fsp.lstat(target).catch(ignoreMissing)) throw stale();
    scan.signal?.throwIfAborted();
    await fsp.rename(temp, target);
  }

  try {
    for (const item of changes) {
      await update(item);
      applied.push(item);
    }
  }
  catch (cause) {
    failed(cause, applied);
  }
  return { applied };
}

function applySync(settings: SyncSettings, state: State, changes: readonly SyncChange[]): SyncResult {
  const { src, dest, scan } = settings;
  const desired = new Map(state.source.entries.map(entry => [entry.path, entry]));
  const applied: SyncChange[] = [];

  function update(item: SyncChange) {
    const file = path.join(src, item.path);
    const target = path.join(dest, item.path);
    scan.signal?.throwIfAborted();
    if (item.path === '.') {
      fs.mkdirSync(dest, { recursive: true });
      return;
    }
    checkParent(item.path, state.targetPath, fs.realpathSync(path.dirname(target)));
    if (item.type === 'remove') {
      if (item.entryType === 'directory') fs.rmdirSync(target);
      else fs.unlinkSync(target);
      return;
    }
    if (item.entryType === 'directory') {
      fs.mkdirSync(target);
      return;
    }
    checkParent(item.path, state.sourcePath, fs.realpathSync(path.dirname(file)));
    const stats = statEntrySync(file, 'preserve');
    using stage = fs.mkdtempDisposableSync(path.join(path.dirname(target), '.pwd-fs-sync-'));
    const temp = path.join(stage.path, 'entry');
    if (item.entryType === 'symlink') {
      if (!stats.isSymbolicLink()) throw stale();
      copyLinkSync(file, temp);
      verifyCopy(desired.get(item.path), fs.readlinkSync(temp));
    }
    else {
      if (!stats.isFile()) throw stale();
      copyFileSync({ path: file, stats, depth: 0 }, temp);
      verifyCopy(desired.get(item.path), hashSync(temp, scan));
    }
    if (item.type === 'create' && ifPresentSync(() => fs.lstatSync(target))) throw stale();
    scan.signal?.throwIfAborted();
    fs.renameSync(temp, target);
  }

  try {
    for (const item of changes) {
      update(item);
      applied.push(item);
    }
  }
  catch (cause) {
    failed(cause, applied);
  }
  return { applied };
}

/** Capture the source and destination without creating any directories. */
export async function planChanges(src: string, dest: Directory, options: SyncOptions = {}): Promise<SyncPlan> {
  const settings = syncSettings(src, dest, options);
  const state = await capture(settings);
  const changes = plan(state, settings.prune);
  let used = false;
  return Object.freeze({
    changes,
    async apply() {
      if (used) throw stale();
      used = true;
      settings.scan.signal?.throwIfAborted();
      checkPreview(state, await capture(settings));
      return apply(settings, state, changes);
    }
  });
}

/** Bind the blocking preview to copies of the caller's original settings. */
export function planChangesSync(src: string, dest: Directory, options: SyncOptions = {}): SyncPlanSync {
  const settings = syncSettings(src, dest, options);
  const state = captureSync(settings);
  const changes = plan(state, settings.prune);
  let used = false;
  return Object.freeze({
    changes,
    apply() {
      if (used) throw stale();
      used = true;
      settings.scan.signal?.throwIfAborted();
      checkPreview(state, captureSync(settings));
      return applySync(settings, state, changes);
    }
  });
}

/** Apply immediately without the second scan needed for a deferred preview. */
export async function syncTo(src: string, dest: Directory, options: SyncOptions = {}) {
  const settings = syncSettings(src, dest, options);
  const state = await capture(settings);
  return apply(settings, state, plan(state, settings.prune));
}

/** Apply the same ordered changes on the calling thread. */
export function syncToSync(src: string, dest: Directory, options: SyncOptions = {}) {
  const settings = syncSettings(src, dest, options);
  const state = captureSync(settings);
  return applySync(settings, state, plan(state, settings.prune));
}
