/**
 * Protects working directories, ancestors and filesystem roots during deletion.
 * Traversal visits descendants without following links. The caller chooses
 * whether to remove the selected directory or keep it and empty its contents.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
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
  pwd: string,
  file: string,
  options: RemoveOptions = {},
  empty = false
) {
  checkRemoval(pwd, file, empty);

  await traverse(file, removalTree(options, empty), {
    ignoreMissing: !empty && options.force === true,
    /** Check directory aliases at the root while leaving final links unexpanded. */
    async enter(entry) {
      if (entry.depth === 0 && entry.stats.isDirectory()) {
        checkRemoval(await realpathWithMissing(pwd), await fsp.realpath(file), empty, file);
      }
    },
    /** Remove the entry after its children unless the caller requested an empty directory. */
    async leave(entry) {
      if (keepRoot(entry, empty)) return;
      if (entry.stats.isDirectory()) await fsp.rmdir(entry.path);
      else await fsp.unlink(entry.path);
    }
  });
}

/** Apply directory protection before descent and unlink children before removing their parents. */
export function removeSync(pwd: string, file: string, options: RemoveOptions = {}, empty = false) {
  checkRemoval(pwd, file, empty);

  traverseSync(file, removalTree(options, empty), {
    ignoreMissing: !empty && options.force === true,
    /** Check the resolved starting directory before removing the first child. */
    enter(entry) {
      if (entry.depth === 0 && entry.stats.isDirectory()) {
        checkRemoval(realpathWithMissingSync(pwd), fs.realpathSync(file), empty, file);
      }
    },
    /** Unlink final links as entries and preserve the root of an emptying operation. */
    leave(entry) {
      if (keepRoot(entry, empty)) return;
      if (entry.stats.isDirectory()) fs.rmdirSync(entry.path);
      else fs.unlinkSync(entry.path);
    }
  });
}
