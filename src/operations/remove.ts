import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { contains, realpathWithMissing, realpathWithMissingSync } from '../internal/paths';
import { traverse, traverseSync, type Entry } from '../internal/traversal';
import type { RemoveOptions } from '../types';

export function checkRemoval(pwd: string, file: string, empty: boolean, original = file) {
  const keepPwd = empty && path.relative(file, pwd) === '';
  if (file === path.parse(file).root || (!keepPwd && contains(file, pwd))) {
    throw Object.assign(new Error('Cannot delete a protected directory: ' + original), {
      code: 'ERR_FS_PROTECTED_PATH', path: original
    });
  }
}

function keepRoot(entry: Entry, empty: boolean) {
  if (!empty || entry.depth !== 0) return false;
  if (!entry.stats.isDirectory()) {
    throw Object.assign(new Error('Expected a directory: ' + entry.path), {
      code: 'ENOTDIR', path: entry.path
    });
  }
  return true;
}

export async function remove(pwd: string, file: string, options: RemoveOptions = {}, empty = false) {
  checkRemoval(pwd, file, empty);
  const recursive = empty || options.recursive === true;
  await traverse(file, { ...options, symlinks: 'preserve', recursive }, {
    ignoreMissing: !empty && options.force === true,
    async enter(entry) {
      // Check aliases before visiting any children. A final symlink is unlinked as an entry.
      if (entry.depth === 0 && entry.stats.isDirectory()) {
        checkRemoval(await realpathWithMissing(pwd), await fsp.realpath(file), empty, file);
      }
    },
    async leave(entry) {
      if (keepRoot(entry, empty)) return;
      if (entry.stats.isDirectory()) await fsp.rmdir(entry.path);
      else await fsp.unlink(entry.path);
    }
  });
}

export function removeSync(pwd: string, file: string, options: RemoveOptions = {}, empty = false) {
  checkRemoval(pwd, file, empty);
  const recursive = empty || options.recursive === true;
  traverseSync(file, { ...options, symlinks: 'preserve', recursive }, {
    ignoreMissing: !empty && options.force === true,
    enter(entry) {
      if (entry.depth === 0 && entry.stats.isDirectory()) {
        checkRemoval(realpathWithMissingSync(pwd), fs.realpathSync(file), empty, file);
      }
    },
    leave(entry) {
      if (keepRoot(entry, empty)) return;
      if (entry.stats.isDirectory()) fs.rmdirSync(entry.path);
      else fs.unlinkSync(entry.path);
    }
  });
}
