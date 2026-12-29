/**
 * Applies mode and ownership changes to selected entries after visiting children.
 * The traversal engine schedules work and detects cycles. Platform-specific
 * permission and ownership behavior stays here.
 */

import type { FileSystemAdapter } from '../adapters/adapter';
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
export async function chmod(
  io: FileSystemAdapter,
  file: string,
  mode: number,
  options: PermissionOptions = {}
) {
  await traverse(io, file, permissionTree(options), {
    /** Defer directory restrictions until all children have been processed. */
    leave: entry => io.promises.chmod(entry.path, mode)
  });
}

/** Apply a single mode in postorder to the selected entries. */
export function chmodSync(
  io: FileSystemAdapter,
  file: string,
  mode: number,
  options: PermissionOptions = {}
) {
  traverseSync(io, file, permissionTree(options), {
    /** Finish child changes before possibly removing traversal rights. */
    leave: entry => io.fs.chmodSync(entry.path, mode)
  });
}

/** Preserve omitted IDs per entry. Windows only checks whether the named entry exists. */
export async function chown(io: FileSystemAdapter, file: string, options: ChownOptions = {}) {
  if (process.platform === 'win32') {
    await io.promises.lstat(file);
    return;
  }

  await traverse(io, file, permissionTree(options), {
    /** Read defaults from this entry because sibling ownership can differ. */
    leave: entry => io.promises.chown(
      entry.path,
      options.uid ?? Number(entry.stats.uid),
      options.gid ?? Number(entry.stats.gid)
    )
  });
}

/** Set ownership serially where supported and retain each entry’s unspecified IDs. */
export function chownSync(io: FileSystemAdapter, file: string, options: ChownOptions = {}) {
  if (process.platform === 'win32') {
    io.fs.lstatSync(file);
    return;
  }

  traverseSync(io, file, permissionTree(options), {
    /** Keep the current entry’s owner or group when the corresponding ID is omitted. */
    leave: entry => io.fs.chownSync(
      entry.path,
      options.uid ?? Number(entry.stats.uid),
      options.gid ?? Number(entry.stats.gid)
    )
  });
}

/** Preserve omitted IDs from the link itself, even when its target is missing. */
export async function lchown(
  io: FileSystemAdapter,
  file: string,
  { uid, gid }: Pick<ChownOptions, 'uid' | 'gid'> = {}
) {
  const stats = await io.promises.lstat(file);
  if (process.platform !== 'win32') await io.promises.lchown(file, uid ?? stats.uid, gid ?? stats.gid);
}

/** Windows checks existence just as it does for chown. */
export function lchownSync(
  io: FileSystemAdapter,
  file: string,
  { uid, gid }: Pick<ChownOptions, 'uid' | 'gid'> = {}
) {
  const stats = io.fs.lstatSync(file);
  if (process.platform !== 'win32') io.fs.lchownSync(file, uid ?? stats.uid, gid ?? stats.gid);
}
