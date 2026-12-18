import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { checkOverlap, checkParents } from '../internal/copy-paths';
import { normalizeError } from '../internal/normalize-error';
import { traverse, traverseSync, type Entry } from '../internal/traversal';
import type { CopyOptions } from '../types';
import { isMissing } from './access';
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

// Preflight must skip the same branches as the actual copy, including
// dangling links. A user filter can have side effects, so call it only once.
function childFilter(src: string, dest: string, options: CopyOptions) {
  const decisions = options.overwrite && options.filter ? new Map<string, boolean>() : undefined;
  return (file: string) => {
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

function ignoreMissing(reason: unknown) {
  if (!isMissing(reason)) throw reason;
  return undefined;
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

export async function copy(src: string, dest: string, options: CopyOptions = {}) {
  const { umask = 0o000, overwrite = false, symlinks = 'preserve', signal } = options;
  const mode = 0o777 & ~umask;
  let target = dest;
  const includeChild = childFilter(src, dest, options);

  await traverse(src, { ...options, recursive: true }, {
    includeChild,
    async enter(entry) {
      const file = destination(src, dest, entry);
      if (entry.depth === 0) {
        if (!include(src, dest, options)) return false;
        checkOverlap(src, dest);
        target = checkParents(src, dest, await fsp.realpath(path.dirname(src)), await fsp.realpath(path.dirname(dest)));
        if (overwrite && (symlinks === 'follow' || options.filter)) {
          // A nested source link can point inside the target about to be removed.
          await traverse(src, options, {
            includeChild,
            async enter(child) {
              if (symlinks === 'follow') checkOverlap(await fsp.realpath(child.path), target);
            }
          });
        }
      }
      if (symlinks === 'follow') checkOverlap(await fsp.realpath(entry.path), target);
      signal?.throwIfAborted();
      if (entry.depth === 0 && overwrite) {
        if (entry.stats.isSymbolicLink()) {
          const referent = await fsp.realpath(src).catch(ignoreMissing);
          if (referent) checkOverlap(referent, target);
        }
        await remove(dest, options).catch(ignoreMissing);
        signal?.throwIfAborted();
      }
      if (entry.stats.isDirectory()) {
        await fsp.mkdir(file, { mode: process.platform === 'win32' ? mode : 0o700 });
      }
      else if (entry.stats.isSymbolicLink()) {
        await copyLink(entry.path, file);
      }
      else {
        await fsp.copyFile(entry.path, file, fs.constants.COPYFILE_EXCL);
        await fsp.chmod(file, 0o666 & ~umask);
      }
      return true;
    },
    async leave(entry) {
      if (entry.stats.isDirectory() && process.platform !== 'win32') {
        await fsp.chmod(destination(src, dest, entry), mode);
      }
    }
  });
}

export function copySync(src: string, dest: string, options: CopyOptions = {}) {
  const { umask = 0o000, overwrite = false, symlinks = 'preserve', signal } = options;
  const mode = 0o777 & ~umask;
  let target = dest;
  const includeChild = childFilter(src, dest, options);

  traverseSync(src, { ...options, recursive: true }, {
    includeChild,
    enter(entry) {
      const file = destination(src, dest, entry);
      if (entry.depth === 0) {
        if (!include(src, dest, options)) return false;
        checkOverlap(src, dest);
        target = checkParents(src, dest, fs.realpathSync(path.dirname(src)), fs.realpathSync(path.dirname(dest)));
        if (overwrite && (symlinks === 'follow' || options.filter)) {
          traverseSync(src, options, {
            includeChild,
            enter(child) {
              if (symlinks === 'follow') checkOverlap(fs.realpathSync(child.path), target);
            }
          });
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
        try {
          removeSync(dest, options);
        }
        catch (reason) {
          ignoreMissing(reason);
        }
      }
      if (entry.stats.isDirectory()) {
        fs.mkdirSync(file, { mode: process.platform === 'win32' ? mode : 0o700 });
      }
      else if (entry.stats.isSymbolicLink()) {
        copyLinkSync(entry.path, file);
      }
      else {
        fs.copyFileSync(entry.path, file, fs.constants.COPYFILE_EXCL);
        fs.chmodSync(file, 0o666 & ~umask);
      }
      return true;
    },
    leave(entry) {
      if (entry.stats.isDirectory() && process.platform !== 'win32') {
        fs.chmodSync(destination(src, dest, entry), mode);
      }
    }
  });
}
