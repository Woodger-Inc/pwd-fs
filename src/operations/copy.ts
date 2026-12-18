import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { checkOverlap, checkParents } from '../internal/copy-paths';
import { normalizeError } from '../internal/normalize-error';
import { traverse, traverseSync, type Entry } from '../internal/traversal';
import type { CopyOptions } from '../types';
import { isMissing } from './access';
import { remove, removeSync } from './remove';

function include(entry: Entry, target: string, options: CopyOptions) {
  try {
    const keep = options.filter?.(entry.path, target) !== false;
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

  await traverse(src, { ...options, recursive: true }, {
    async enter(entry) {
      const file = destination(src, dest, entry);
      if (!include(entry, file, options)) return false;
      if (entry.depth === 0) {
        target = checkParents(src, dest, await fsp.realpath(path.dirname(src)), await fsp.realpath(path.dirname(dest)));
        if (symlinks === 'follow' && overwrite) {
          // A nested source link can point inside the target about to be removed.
          await traverse(src, options, {
            async enter(child) {
              checkOverlap(await fsp.realpath(child.path), target);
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

  traverseSync(src, { ...options, recursive: true }, {
    enter(entry) {
      const file = destination(src, dest, entry);
      if (!include(entry, file, options)) return false;
      if (entry.depth === 0) {
        target = checkParents(src, dest, fs.realpathSync(path.dirname(src)), fs.realpathSync(path.dirname(dest)));
        if (symlinks === 'follow' && overwrite) {
          traverseSync(src, options, {
            enter(child) {
              checkOverlap(fs.realpathSync(child.path), target);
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
