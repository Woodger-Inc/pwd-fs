/**
 * Compare content snapshots without changing either directory. Preserve the
 * ancestors of excluded entries and order mutations by their dependencies.
 */

import path from 'node:path';
import { destinationPath, type FileSystemAdapter } from '../adapters/adapter';
import { diff, snapshot, snapshotSync } from '../operations/snapshot';
import type { Directory, DirectorySnapshot, SnapshotEntry, SyncChange, SyncOptions } from '../types';
import { checkOverlap } from './copy-paths';
import { exclusionPatterns } from './exclude';
import { ifPresentSync, ignoreMissing, realpathWithMissing, realpathWithMissingSync, resolvePath } from './paths';
import { traversalOptions } from './traversal';

/** Capture options and root paths before asynchronous work starts. */
export function syncSettings(
  io: FileSystemAdapter,
  src: string,
  destination: Directory,
  options: SyncOptions
) {
  const dest = resolvePath(io, src, destinationPath(io, destination));
  const scan = { ...traversalOptions(options), hash: true, exclude: exclusionPatterns(options.exclude) };
  scan.signal?.throwIfAborted();
  checkOverlap(src, dest);
  return { src, dest, scan, prune: options.prune === true };
}

export type SyncSettings = ReturnType<typeof syncSettings>;

interface State {
  source: DirectorySnapshot;
  target: DirectorySnapshot | undefined;
  sourcePath: string;
  targetPath: string;
  protectedDirs: Set<string>;
}

/** Retain directories needed to reach an excluded entry, even when pruning an entire branch. */
function exclusions(dest: string) {
  const protectedDirs = new Set<string>();
  function protect(file: string) {
    for (let dir = path.dirname(file); dir !== dest; dir = path.dirname(dir)) {
      protectedDirs.add(path.relative(dest, dir));
    }
  }
  return { protectedDirs, protect };
}

/** Check resolved ancestors too, including aliases above a missing destination. */
export async function capture(
  io: FileSystemAdapter,
  { src, dest, scan }: SyncSettings
): Promise<State> {
  const sourcePath = await io.promises.realpath(src);
  const targetPath = await realpathWithMissing(io, dest);
  checkOverlap(sourcePath, targetPath);
  const { protectedDirs, protect } = exclusions(dest);
  const source = await snapshot(io, src, scan);
  const exists = await io.promises.lstat(dest).catch(ignoreMissing);
  const target = exists ? await snapshot(io, dest, scan, protect) : undefined;
  return { source, target, sourcePath, targetPath, protectedDirs };
}

/** Only a missing destination root is empty. Never suppress errors from descendants. */
export function captureSync(io: FileSystemAdapter, { src, dest, scan }: SyncSettings): State {
  const sourcePath = io.fs.realpathSync(src);
  const targetPath = realpathWithMissingSync(io, dest);
  checkOverlap(sourcePath, targetPath);
  const { protectedDirs, protect } = exclusions(dest);
  const source = snapshotSync(io, src, scan);
  const exists = ifPresentSync(() => io.fs.lstatSync(dest));
  const target = exists ? snapshotSync(io, dest, scan, protect) : undefined;
  return { source, target, sourcePath, targetPath, protectedDirs };
}

/** Never remove the root or recursively remove an entry outside the preview. */
function change(type: SyncChange['type'], entry: SnapshotEntry): SyncChange {
  if (entry.type === 'other') {
    throw Object.assign(new Error('Unsupported synchronization entry: ' + entry.path), {
      code: 'ENOTSUP', path: entry.path
    });
  }
  return Object.freeze({ type, path: entry.path, entryType: entry.type });
}

/** Remove conflicting types before creation and defer independent pruning until the end. */
export function plan(state: State, prune: boolean) {
  const { source, target, protectedDirs } = state;
  const current = target ?? { root: '', entries: [] };
  const desired = new Map(source.entries.map(entry => [entry.path, entry]));
  const existing = new Map(current.entries.map(entry => [entry.path, entry]));
  const writes: SyncChange[] = [];
  const removals: SyncChange[] = [];
  const conflicts = new Set<string>();
  if (!target) writes.push(change('create', { type: 'directory', path: '.' }));

  for (const item of diff(current, source)) {
    const before = existing.get(item.path);
    const after = desired.get(item.path);
    if (item.type === 'typeChanged') {
      if (!prune || protectedDirs.has(item.path)) {
        throw Object.assign(new Error('Conflicting entry type: ' + item.path), {
          code: 'ERR_FS_SYNC_CONFLICT', path: item.path
        });
      }
      conflicts.add(item.path);
    }
    if (before && prune && item.type !== 'modified' && !protectedDirs.has(item.path)) {
      removals.push(change('remove', before));
    }
    if (after) writes.push(change(item.type === 'modified' ? 'update' : 'create', after));
  }

  const first: SyncChange[] = [];
  const last: SyncChange[] = [];
  for (const removal of removals.reverse()) {
    let name = removal.path;
    while (name !== '.' && !conflicts.has(name)) name = path.dirname(name);
    (name === '.' ? last : first).push(removal);
  }
  return Object.freeze([...first, ...writes, ...last]);
}

/** Include aliases and newly protected paths in the check, even when file bytes are unchanged. */
export function checkPreview(before: State, now: State) {
  if (before.sourcePath !== now.sourcePath || before.targetPath !== now.targetPath
    || Boolean(before.target) !== Boolean(now.target)
    || before.protectedDirs.size !== now.protectedDirs.size
    || [...before.protectedDirs].some(dir => !now.protectedDirs.has(dir))
    || diff(before.source, now.source).length
    || (before.target && now.target && diff(before.target, now.target).length)) {
    throw stale();
  }
}

/** Report a stale preview without guessing how the caller wants to resolve a conflict. */
export function stale() {
  return Object.assign(new Error('Directory state changed since preview'), { code: 'ERR_FS_STALE_PLAN' });
}
