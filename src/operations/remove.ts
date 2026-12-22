/**
 * Protects working directories, ancestors and filesystem roots during deletion.
 * Traversal visits descendants without following links. The caller chooses
 * whether to remove the selected directory or keep it and empty its contents.
 */

import path from 'node:path';
import type { FileSystemAdapter } from '../adapters/adapter';
import { contains, realpathWithMissing, realpathWithMissingSync } from '../internal/paths';
import {
  traversalOptions,
  traverse,
  traverseSync,
  type Entry,
  type TreeOptions
} from '../internal/traversal';
import type { RemoveOptions } from '../types';

/** Reject roots and ancestors of the working directory, retaining the caller’s path for errors. */
export function checkRemoval(pwd: string, file: string, empty: boolean, original = file) {
  const keepPwd = empty && path.relative(file, pwd) === '';
  if (file === path.parse(file).root || (!keepPwd && contains(file, pwd))) {
    throw Object.assign(new Error('Cannot delete a protected directory: ' + original), {
      code: 'ERR_FS_PROTECTED_PATH', path: original
    });
  }
}

/** When emptying a directory, retain the starting entry and reject files and links there. */
function keepRoot(entry: Entry, empty: boolean) {
  if (!empty || entry.depth !== 0) return false;

  if (!entry.stats.isDirectory()) {
    throw Object.assign(new Error('Expected a directory: ' + entry.path), {
      code: 'ENOTDIR', path: entry.path
    });
  }

  return true;
}

/** Never follow links, even if the caller reuses options from a different traversal. */
function removalTree(options: RemoveOptions, empty: boolean): TreeOptions {
  const recursive = empty || options.recursive === true;
  return { ...traversalOptions(options), symlinks: 'preserve', recursive };
}

/** Check both lexical and resolved directory paths before allowing removal to descend. */
export async function remove(
  io: FileSystemAdapter,
  pwd: string,
  file: string,
  options: RemoveOptions = {},
  empty = false
) {
  checkRemoval(pwd, file, empty);

  await traverse(io, file, removalTree(options, empty), {
    ignoreMissing: !empty && options.force === true,
    /** Check directory aliases at the root while leaving final links unexpanded. */
    async enter(entry) {
      if (entry.depth === 0 && entry.stats.isDirectory()) {
        checkRemoval(await realpathWithMissing(io, pwd), await io.promises.realpath(file), empty, file);
      }
    },
    /** Remove the entry after its children unless the caller requested an empty directory. */
    async leave(entry) {
      if (keepRoot(entry, empty)) return;
      if (entry.stats.isDirectory()) await io.promises.rmdir(entry.path);
      else await io.promises.unlink(entry.path);
    }
  });
}

/** Apply directory protection before descent and unlink children before removing their parents. */
export function removeSync(
  io: FileSystemAdapter,
  pwd: string,
  file: string,
  options: RemoveOptions = {},
  empty = false
) {
  checkRemoval(pwd, file, empty);

  traverseSync(io, file, removalTree(options, empty), {
    ignoreMissing: !empty && options.force === true,
    /** Check the resolved starting directory before removing the first child. */
    enter(entry) {
      if (entry.depth === 0 && entry.stats.isDirectory()) {
        checkRemoval(realpathWithMissingSync(io, pwd), io.fs.realpathSync(file), empty, file);
      }
    },
    /** Unlink final links as entries and preserve the root of an emptying operation. */
    leave(entry) {
      if (keepRoot(entry, empty)) return;
      if (entry.stats.isDirectory()) io.fs.rmdirSync(entry.path);
      else io.fs.unlinkSync(entry.path);
    }
  });
}
