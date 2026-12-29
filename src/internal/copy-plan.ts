/**
 * Prepare one set of paths, filters and traversal rules for both passes of a
 * copy. Check the selected tree before the caller can replace the destination.
 */

import type fs from 'node:fs';
import path from 'node:path';
import type { FileSystemAdapter } from '../adapters/adapter';
import type { CopyOptions } from '../types';
import { checkOverlap, checkParents } from './copy-paths';
import { exclusions } from './exclude';
import { normalizeError } from './normalize-error';
import { ifPresentSync, ignoreMissing, realpathWithMissing, realpathWithMissingSync } from './paths';
import {
  statEntry,
  statEntrySync,
  traversalOptions,
  traverse,
  traverseSync,
  type Entry
} from './traversal';
import { checkDurability } from './write-options';

/** Only copyTo can opt into creating missing parents. Both methods always recurse. */
export function planCopy(io: FileSystemAdapter, src: string, dest: string, options: CopyOptions, parents: boolean) {
  const controls = traversalOptions(options);
  controls.signal?.throwIfAborted();
  const { atomic = false, durable = false } = options;
  if (typeof atomic !== 'boolean') throw new TypeError('atomic must be a boolean');
  checkDurability(io, dest, durable);
  const singleFile = atomic || durable;
  const { exclude, filter, overwrite, symlinks = 'preserve', umask } = options;
  const excluded = exclusions(src, exclude);
  if (excluded(src)) return undefined;

  const tree = { ...controls, recursive: true, symlinks };
  const replacement = overwrite ? { ...controls, recursive: true, force: true } : undefined;
  const preflight = !singleFile && Boolean(
    (overwrite && (filter || exclude?.length))
    || ((overwrite || parents) && symlinks === 'follow')
  );
  const decisions = preflight && filter ? new Map<string, boolean>() : undefined;

  /** Use the same final path for the filter, entry creation and permission changes. */
  const destination = (file: string) => path.join(dest, path.relative(src, file));

  /** Check cancellation even when the filter skips the entry. */
  function include(file: string) {
    try {
      const keep = filter?.call(options, file, destination(file)) !== false;
      controls.signal?.throwIfAborted();
      return keep;
    }
    catch (reason) {
      throw normalizeError(reason);
    }
  }

  /** Check the root after stat, before resolving a destination the filter might skip. */
  function includeRoot(entry: Entry) {
    if (!include(src)) return false;
    checkOverlap(src, dest);
    if (singleFile) requireRegularFile(src, entry.stats);
    return true;
  }

  /** Never call a user filter twice or follow a link in an excluded subtree. */
  function includeChild(file: string) {
    if (excluded(file)) return false;
    if (!filter) return true;

    const known = decisions?.get(file);
    if (known !== undefined) return known;

    const result = include(file);
    decisions?.set(file, result);
    return result;
  }

  return {
    src, dest, parent: path.dirname(dest), parents, umask, tree, replacement, atomic, durable, singleFile,
    preflight, refreshRoot: Boolean(filter), includeRoot, includeChild, destination
  };
}

export type CopyPlan = NonNullable<ReturnType<typeof planCopy>>;

/** Never descend into a tree or open a special file for single-file publication. */
export function requireRegularFile(file: string, stats: fs.Stats | fs.BigIntStats) {
  if (!stats.isFile()) {
    throw Object.assign(new Error('Atomic and durable copies require a regular file: ' + file), {
      code: 'ENOTSUP', path: file
    });
  }
}

// The filter can replace the root directory. Use its current identity for cycle
// checks and retain only permissions allowed before and after the filter ran.
function refreshDirectory(entry: Entry, current: fs.BigIntStats) {
  if (!current.isDirectory()) {
    throw Object.assign(new Error('Expected a directory: ' + entry.path), {
      code: 'ENOTDIR', path: entry.path
    });
  }

  current.mode &= entry.stats.mode;
  entry.stats = current;
}

/** Resolve parent aliases and check every followed source before replacement. */
export async function checkDestination(io: FileSystemAdapter, plan: CopyPlan, root: Entry) {
  const { src, dest, parent, parents, tree, includeChild } = plan;
  const resolved = parents ? await realpathWithMissing(io, parent) : await io.promises.realpath(parent);
  const target = checkParents(src, dest, await io.promises.realpath(path.dirname(src)), resolved);

  if (plan.preflight) {
    await traverse(io, src, tree, {
      includeChild,
      /** A nested link can lead into the tree about to be removed. */
      async enter(child) {
        if (tree.symlinks === 'follow') checkOverlap(await io.promises.realpath(child.path), target);
      }
    });
  }

  if (plan.refreshRoot && plan.singleFile) {
    requireRegularFile(src, await statEntry(io, src, tree.symlinks));
  }
  else if (plan.refreshRoot && root.stats.isDirectory()) {
    refreshDirectory(root, await statEntry(io, src, tree.symlinks));
  }
  // Replacing a preserved link's own target would break the source link.
  if (plan.replacement && root.stats.isSymbolicLink()) {
    tree.signal?.throwIfAborted();
    const referent = await io.promises.realpath(src).catch(ignoreMissing);
    if (referent) checkOverlap(referent, target);
  }
  return target;
}

/** Run the same checks serially without scheduling asynchronous work. */
export function checkDestinationSync(io: FileSystemAdapter, plan: CopyPlan, root: Entry) {
  const { src, dest, parent, parents, tree, includeChild } = plan;
  const resolved = parents ? realpathWithMissingSync(io, parent) : io.fs.realpathSync(parent);
  const target = checkParents(src, dest, io.fs.realpathSync(path.dirname(src)), resolved);

  if (plan.preflight) {
    traverseSync(io, src, tree, {
      includeChild,
      /** Protect followed targets during the replacement check. */
      enter(child) {
        if (tree.symlinks === 'follow') checkOverlap(io.fs.realpathSync(child.path), target);
      }
    });
  }

  if (plan.refreshRoot && plan.singleFile) {
    requireRegularFile(src, statEntrySync(io, src, tree.symlinks));
  }
  else if (plan.refreshRoot && root.stats.isDirectory()) {
    refreshDirectory(root, statEntrySync(io, src, tree.symlinks));
  }
  if (plan.replacement && root.stats.isSymbolicLink()) {
    tree.signal?.throwIfAborted();
    const referent = ifPresentSync(() => io.fs.realpathSync(src));
    if (referent) checkOverlap(referent, target);
  }
  return target;
}
