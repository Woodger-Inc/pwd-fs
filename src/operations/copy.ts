/**
 * Coordinates a tree copy from an absolute source to the final destination.
 * Checks and filters run before destructive replacement. Traversal schedules the
 * work and the entry helpers transfer data and calculate creation permissions.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { checkOverlap, checkParents } from '../internal/copy-paths';
import { exclusions } from '../internal/exclude';
import { normalizeError } from '../internal/normalize-error';
import { ignoreMissing, realpathWithMissing, realpathWithMissingSync } from '../internal/paths';
import { traverse, traverseSync, type Entry } from '../internal/traversal';
import type { CopyOptions, CopyToOptions } from '../types';
import { copyFile, copyFileSync, createDirectory, createDirectorySync } from './copy-entry';
import { remove, removeSync } from './remove';

/** Honor cancellation triggered inside a filter and normalize values thrown by user code. */
function include(source: string, target: string, options: CopyOptions) {
  try {
    const keep = options.filter?.(source, target) !== false;
    options.signal?.throwIfAborted();
    return keep;
  }
  catch (reason) {
    throw normalizeError(reason);
  }
}

/** Preserve each entry’s path below the source when mapping it to the destination. */
function destination(root: string, target: string, entry: Entry) {
  return path.join(target, path.relative(root, entry.path));
}

// Only the root is filtered after stat. Use its current identity for cycle checks
// and retain only permissions allowed both before and after the filter ran.
function refreshDirectory(entry: Entry, current: fs.Stats) {
  if (!current.isDirectory()) {
    throw Object.assign(new Error('Expected a directory: ' + entry.path), {
      code: 'ENOTDIR', path: entry.path
    });
  }

  current.mode &= entry.stats.mode;
  entry.stats = current;
}

/** Check exclusions, filters and followed links before replacing a target or creating parents. */
function needsPreflight({ overwrite, parents, symlinks, filter, exclude }: CopyToOptions) {
  return Boolean(
    (overwrite && (filter || exclude?.length))
    || ((overwrite || parents) && symlinks === 'follow')
  );
}

// Preflight must skip the same branches as the actual copy, including
// dangling links. A user filter can have side effects, so call it only once.
function copyFilter(src: string, dest: string, options: CopyToOptions) {
  options.signal?.throwIfAborted();
  const excluded = exclusions(src, options.exclude);
  if (excluded(src)) return undefined;

  const decisions = needsPreflight(options) && options.filter
    ? new Map<string, boolean>()
    : undefined;

  /** Reuse preflight decisions so the filter runs at most once per included path. */
  return (file: string) => {
    if (excluded(file)) return false;
    if (!options.filter) return true;

    const known = decisions?.get(file);
    if (known !== undefined) return known;

    const result = include(file, path.join(dest, path.relative(src, file)), options);
    decisions?.set(file, result);
    return result;
  };
}

/** Use a Windows junction only for an existing directory target. */
function linkType(stats: fs.Stats | undefined): fs.symlink.Type {
  return stats?.isDirectory() ? 'junction' : 'file';
}

/** Preserve the stored target text even if the original link no longer resolves. */
async function copyLink(src: string, dest: string) {
  const value = await fsp.readlink(src);
  let type: fs.symlink.Type | undefined;

  if (process.platform === 'win32') {
    type = linkType(await fsp.stat(src).catch(ignoreMissing));
  }

  await fsp.symlink(value, dest, type);
}

/** Copy a link without requiring its target to exist on POSIX. */
function copyLinkSync(src: string, dest: string) {
  const type = process.platform === 'win32'
    ? linkType(fs.statSync(src, { throwIfNoEntry: false }))
    : undefined;

  fs.symlinkSync(fs.readlinkSync(src), dest, type);
}

/** Check the selected tree before replacement and finalize directory modes after their children. */
export async function copy(pwd: string, src: string, dest: string, options: CopyToOptions = {}) {
  const { umask, parents, overwrite = false, symlinks = 'preserve', signal } = options;
  const directoryModes = new WeakMap<Entry, number>();
  let target = dest;

  const includeChild = copyFilter(src, dest, options);
  if (!includeChild) return;

  await traverse(src, { ...options, recursive: true }, {
    includeChild,
    /** Validate the root before mutation and create parents before their children. */
    async enter(entry) {
      const file = destination(src, dest, entry);

      if (entry.depth === 0) {
        if (!include(src, dest, options)) return false;

        checkOverlap(src, dest);
        const parent = path.dirname(dest);
        const resolved = parents ? await realpathWithMissing(parent) : await fsp.realpath(parent);
        target = checkParents(src, dest, await fsp.realpath(path.dirname(src)), resolved);

        if (needsPreflight(options)) {
          // A nested source link can point inside the target about to be removed.
          await traverse(src, options, {
            includeChild,
            /** Reject followed sources inside the destination before it can be removed. */
            async enter(child) {
              if (symlinks === 'follow') {
                checkOverlap(await fsp.realpath(child.path), target);
              }
            }
          });
        }

        if (options.filter && entry.stats.isDirectory()) {
          const stat = symlinks === 'follow' ? fsp.stat : fsp.lstat;
          refreshDirectory(entry, await stat(src));
        }
      }

      if (symlinks === 'follow') {
        checkOverlap(await fsp.realpath(entry.path), target);
      }

      signal?.throwIfAborted();
      if (entry.depth === 0 && overwrite) {
        if (entry.stats.isSymbolicLink()) {
          const referent = await fsp.realpath(src).catch(ignoreMissing);
          if (referent) checkOverlap(referent, target);
        }

        await remove(pwd, dest, { ...options, recursive: true, force: true });
        signal?.throwIfAborted();
      }

      if (entry.depth === 0 && parents) {
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        signal?.throwIfAborted();
      }

      if (entry.stats.isDirectory()) {
        if (process.platform === 'win32') {
          await fsp.mkdir(file);
        }
        else {
          directoryModes.set(entry, await createDirectory(entry, file, umask));
        }
      }
      else if (entry.stats.isSymbolicLink()) {
        await copyLink(entry.path, file);
      }
      else {
        await copyFile(entry, file, umask);
      }

      return true;
    },
    /** Restore the final mode only after all writes in this directory have settled. */
    async leave(entry) {
      const mode = directoryModes.get(entry);
      if (mode !== undefined && mode !== 0o700) {
        await fsp.chmod(destination(src, dest, entry), mode);
      }
    }
  });
}

/** Copy each selected branch serially after checking the final destination for overlap. */
export function copySync(pwd: string, src: string, dest: string, options: CopyToOptions = {}) {
  const { umask, parents, overwrite = false, symlinks = 'preserve', signal } = options;
  const directoryModes = new WeakMap<Entry, number>();
  let target = dest;

  const includeChild = copyFilter(src, dest, options);
  if (!includeChild) return;

  traverseSync(src, { ...options, recursive: true }, {
    includeChild,
    /** Check replacement safety at the root, then create each selected entry. */
    enter(entry) {
      const file = destination(src, dest, entry);

      if (entry.depth === 0) {
        if (!include(src, dest, options)) return false;

        checkOverlap(src, dest);
        const parent = path.dirname(dest);
        const resolved = parents ? realpathWithMissingSync(parent) : fs.realpathSync(parent);
        target = checkParents(src, dest, fs.realpathSync(path.dirname(src)), resolved);

        if (needsPreflight(options)) {
          traverseSync(src, options, {
            includeChild,
            /** Protect followed targets during the replacement check. */
            enter(child) {
              if (symlinks === 'follow') {
                checkOverlap(fs.realpathSync(child.path), target);
              }
            }
          });
        }

        if (options.filter && entry.stats.isDirectory()) {
          const stat = symlinks === 'follow' ? fs.statSync : fs.lstatSync;
          refreshDirectory(entry, stat(src));
        }
      }

      if (symlinks === 'follow') {
        checkOverlap(fs.realpathSync(entry.path), target);
      }

      signal?.throwIfAborted();
      if (entry.depth === 0 && overwrite) {
        try {
          if (entry.stats.isSymbolicLink()) checkOverlap(fs.realpathSync(src), target);
        }
        catch (reason) {
          ignoreMissing(reason);
        }

        removeSync(pwd, dest, { ...options, recursive: true, force: true });
      }

      if (entry.depth === 0 && parents) fs.mkdirSync(path.dirname(dest), { recursive: true });

      if (entry.stats.isDirectory()) {
        if (process.platform === 'win32') {
          fs.mkdirSync(file);
        }
        else {
          directoryModes.set(entry, createDirectorySync(entry, file, umask));
        }
      }
      else if (entry.stats.isSymbolicLink()) {
        copyLinkSync(entry.path, file);
      }
      else {
        copyFileSync(entry, file, umask);
      }

      return true;
    },
    /** Apply a restrictive directory mode only after processing its children. */
    leave(entry) {
      const mode = directoryModes.get(entry);
      if (mode !== undefined && mode !== 0o700) {
        fs.chmodSync(destination(src, dest, entry), mode);
      }
    }
  });
}
