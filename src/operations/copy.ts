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

function needsPreflight({ overwrite, parents, symlinks, filter, exclude }: CopyToOptions) {
  return Boolean((overwrite && (filter || exclude?.length)) || ((overwrite || parents) && symlinks === 'follow'));
}

// Preflight must skip the same branches as the actual copy, including
// dangling links. A user filter can have side effects, so call it only once.
function copyFilter(src: string, dest: string, options: CopyToOptions) {
  options.signal?.throwIfAborted();
  const excluded = exclusions(src, options.exclude);
  if (excluded(src)) return undefined;
  const decisions = needsPreflight(options) && options.filter ? new Map<string, boolean>() : undefined;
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

function linkType(stats: fs.Stats | undefined): fs.symlink.Type {
  return stats?.isDirectory() ? 'junction' : 'file';
}

async function copyLink(src: string, dest: string) {
  const value = await fsp.readlink(src);
  let type: fs.symlink.Type | undefined;
  if (process.platform === 'win32') {
    type = linkType(await fsp.stat(src).catch(ignoreMissing));
  }
  await fsp.symlink(value, dest, type);
}

function copyLinkSync(src: string, dest: string) {
  const type = process.platform === 'win32' ? linkType(fs.statSync(src, { throwIfNoEntry: false })) : undefined;
  fs.symlinkSync(fs.readlinkSync(src), dest, type);
}

export async function copy(pwd: string, src: string, dest: string, options: CopyToOptions = {}) {
  const { umask, parents, overwrite = false, symlinks = 'preserve', signal } = options;
  const directoryModes = new WeakMap<Entry, number>();
  let target = dest;
  const includeChild = copyFilter(src, dest, options);
  if (!includeChild) return;

  await traverse(src, { ...options, recursive: true }, {
    includeChild,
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
            async enter(child) {
              if (symlinks === 'follow') checkOverlap(await fsp.realpath(child.path), target);
            }
          });
        }

        if (options.filter && entry.stats.isDirectory()) {
          const stat = symlinks === 'follow' ? fsp.stat : fsp.lstat;
          refreshDirectory(entry, await stat(src));
        }
      }
      if (symlinks === 'follow') checkOverlap(await fsp.realpath(entry.path), target);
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
        if (process.platform === 'win32') await fsp.mkdir(file);
        else directoryModes.set(entry, await createDirectory(entry, file, umask));
      }
      else if (entry.stats.isSymbolicLink()) {
        await copyLink(entry.path, file);
      }
      else {
        await copyFile(entry, file, umask);
      }
      return true;
    },
    async leave(entry) {
      const mode = directoryModes.get(entry);
      if (mode !== undefined && mode !== 0o700) await fsp.chmod(destination(src, dest, entry), mode);
    }
  });
}

export function copySync(pwd: string, src: string, dest: string, options: CopyToOptions = {}) {
  const { umask, parents, overwrite = false, symlinks = 'preserve', signal } = options;
  const directoryModes = new WeakMap<Entry, number>();
  let target = dest;
  const includeChild = copyFilter(src, dest, options);
  if (!includeChild) return;

  traverseSync(src, { ...options, recursive: true }, {
    includeChild,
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
            enter(child) {
              if (symlinks === 'follow') checkOverlap(fs.realpathSync(child.path), target);
            }
          });
        }

        if (options.filter && entry.stats.isDirectory()) {
          const stat = symlinks === 'follow' ? fs.statSync : fs.lstatSync;
          refreshDirectory(entry, stat(src));
        }
      }
      if (symlinks === 'follow') checkOverlap(fs.realpathSync(entry.path), target);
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
        if (process.platform === 'win32') fs.mkdirSync(file);
        else directoryModes.set(entry, createDirectorySync(entry, file, umask));
      }
      else if (entry.stats.isSymbolicLink()) {
        copyLinkSync(entry.path, file);
      }
      else {
        copyFileSync(entry, file, umask);
      }
      return true;
    },
    leave(entry) {
      const mode = directoryModes.get(entry);
      if (mode !== undefined && mode !== 0o700) fs.chmodSync(destination(src, dest, entry), mode);
    }
  });
}
