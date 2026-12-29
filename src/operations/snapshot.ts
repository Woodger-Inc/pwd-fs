/**
 * Inventory a tree without following symbolic links. Keep hashing and link
 * reads inside the traversal budget. Sort after traversal for stable output.
 */

import path from 'node:path';
import type { FileSystemAdapter } from '../adapters/adapter';
import { exclusions } from '../internal/exclude';
import { entryType, traversalOptions, traverse, traverseSync, type Entry } from '../internal/traversal';
import type { DirectorySnapshot, SnapshotChange, SnapshotEntry, SnapshotOptions } from '../types';
import { hash, hashSync } from './content';

/** Compare paths by code unit independently of the machine's locale. */
export function comparePaths(a: { path: string }, b: { path: string }) {
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}

/** Only descendants appear in the result. A link at the root cannot select a remote tree. */
function inventory(root: string, options: SnapshotOptions, onExclude?: (file: string) => void) {
  const entries: SnapshotEntry[] = [];
  const excluded = exclusions(root, options.exclude);
  const controls = traversalOptions(options);

  function includeChild(file: string) {
    if (!excluded(file)) return true;
    onExclude?.(file);
    return false;
  }

  function record(entry: Entry, value?: string) {
    const { stats } = entry;
    const type = entryType(stats);
    if (entry.depth === 0) {
      if (type !== 'directory') {
        throw Object.assign(new Error('Expected a directory: ' + root), { code: 'ENOTDIR', path: root });
      }
      return;
    }
    const name = path.relative(root, entry.path);
    if (type === 'file') {
      entries.push(Object.freeze({
        path: name, type, size: Number(stats.size), mtimeMs: Number(stats.mtimeNs) / 1e6,
        ...(value !== undefined && { hash: value })
      }));
    }
    else if (type === 'symlink') {
      if (value === undefined) throw new TypeError('Missing link target');
      entries.push(Object.freeze({ path: name, type, target: value }));
    }
    else entries.push(Object.freeze({ path: name, type }));
  }

  function finish(): DirectorySnapshot {
    controls.signal?.throwIfAborted();
    return Object.freeze({ root, entries: Object.freeze(entries.sort(comparePaths)) });
  }

  return { controls, includeChild, record, finish };
}

/** Capture selected metadata and optional digests using bounded asynchronous I/O. */
export async function snapshot(
  io: FileSystemAdapter,
  root: string,
  options: SnapshotOptions = {},
  onExclude?: (file: string) => void,
  recursive = true
) {
  const { controls, includeChild, record, finish } = inventory(root, options, onExclude);
  const digest = options.hash;
  await traverse(io, root, controls, {
    includeChild,
    async enter(entry) {
      if (entry.depth && entry.stats.isSymbolicLink()) record(entry, await io.promises.readlink(entry.path));
      else if (entry.depth && digest && entry.stats.isFile()) record(entry, await hash(io, entry.path, controls));
      else record(entry);
      // A shallow watcher still records child directories, but never opens them.
      return recursive || entry.depth === 0;
    }
  });
  return finish();
}

/** Capture the same listing serially. */
export function snapshotSync(
  io: FileSystemAdapter,
  root: string,
  options: SnapshotOptions = {},
  onExclude?: (file: string) => void
) {
  const { controls, includeChild, record, finish } = inventory(root, options, onExclude);
  traverseSync(io, root, controls, {
    includeChild,
    enter(entry) {
      if (entry.depth && entry.stats.isSymbolicLink()) record(entry, io.fs.readlinkSync(entry.path));
      else if (entry.depth && options.hash && entry.stats.isFile()) record(entry, hashSync(io, entry.path, controls));
      else record(entry);
    }
  });
  return finish();
}

/** Prefer content when both files have digests. Directory timestamps reflect child changes. */
function modified(a: SnapshotEntry, b: SnapshotEntry) {
  if (a.type === 'file' && b.type === 'file') {
    return a.size !== b.size || (a.hash && b.hash ? a.hash !== b.hash : a.mtimeMs !== b.mtimeMs);
  }
  return a.type === 'symlink' && b.type === 'symlink' && a.target !== b.target;
}

/** Compare two captured listings without accessing either directory. */
export function diff(before: DirectorySnapshot, after: DirectorySnapshot): readonly SnapshotChange[] {
  const previous = new Map(before.entries.map(entry => [entry.path, entry]));
  const changes: SnapshotChange[] = [];
  for (const entry of after.entries) {
    const { path, type } = entry;
    const old = previous.get(path);
    if (!old) changes.push({ path, type: 'added' });
    else if (old.type !== type) changes.push({ path, type: 'typeChanged' });
    else if (modified(old, entry)) changes.push({ path, type: 'modified' });
    previous.delete(path);
  }
  for (const path of previous.keys()) changes.push({ path, type: 'removed' });
  return changes.sort(comparePaths);
}
