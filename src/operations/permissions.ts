/**
 * Applies mode and ownership changes to selected entries after visiting children.
 * The traversal engine schedules work and detects cycles. Platform-specific
 * permission and ownership behavior stays here.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { traversalOptions, traverse, traverseSync } from '../internal/traversal';
import type { ChownOptions, PermissionOptions } from '../types';

/** Follow a named link by default but skip links during recursive changes. */
function permissionTree(options: PermissionOptions) {
  const { recursive = false, symlinks = recursive ? 'skip' : 'follow' } = options;
  if (symlinks !== 'skip' && symlinks !== 'follow') {
    throw new TypeError('Permission changes support skip or follow for symbolic links');
  }

  return { ...traversalOptions(options), recursive, symlinks };
}

/** Change directory permissions after visiting children to preserve access during traversal. */
export async function chmod(file: string, mode: number, options: PermissionOptions = {}) {
  await traverse(file, permissionTree(options), {
    /** Defer directory restrictions until all children have been processed. */
    leave: entry => fsp.chmod(entry.path, mode)
  });
}

/** Apply a single mode in postorder to the selected entries. */
export function chmodSync(file: string, mode: number, options: PermissionOptions = {}) {
  traverseSync(file, permissionTree(options), {
    /** Finish child changes before possibly removing traversal rights. */
    leave: entry => fs.chmodSync(entry.path, mode)
  });
}

/** Preserve omitted IDs per entry. Windows only checks whether the named entry exists. */
export async function chown(file: string, options: ChownOptions = {}) {
  if (process.platform === 'win32') {
    await fsp.lstat(file);
    return;
  }

  await traverse(file, permissionTree(options), {
    /** Read defaults from this entry because sibling ownership can differ. */
    leave: entry => fsp.chown(
      entry.path,
      options.uid ?? Number(entry.stats.uid),
      options.gid ?? Number(entry.stats.gid)
    )
  });
}

/** Set ownership serially where supported and retain each entry’s unspecified IDs. */
export function chownSync(file: string, options: ChownOptions = {}) {
  if (process.platform === 'win32') {
    fs.lstatSync(file);
    return;
  }

  traverseSync(file, permissionTree(options), {
    /** Keep the current entry’s owner or group when the corresponding ID is omitted. */
    leave: entry => fs.chownSync(
      entry.path,
      options.uid ?? Number(entry.stats.uid),
      options.gid ?? Number(entry.stats.gid)
    )
  });
}
