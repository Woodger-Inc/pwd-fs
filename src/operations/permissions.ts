import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { traverse, traverseSync } from '../internal/traversal';
import type { ChownOptions, PermissionOptions } from '../types';

function permissionTree(options: PermissionOptions) {
  const { recursive = false, symlinks = recursive ? 'skip' : 'follow' } = options;
  if (symlinks !== 'skip' && symlinks !== 'follow') {
    throw new TypeError('Permission changes support skip or follow for symbolic links');
  }
  return { ...options, recursive, symlinks };
}

export async function chmod(file: string, mode: number, options: PermissionOptions = {}) {
  await traverse(file, permissionTree(options), {
    leave: entry => fsp.chmod(entry.path, mode)
  });
}

export function chmodSync(file: string, mode: number, options: PermissionOptions = {}) {
  traverseSync(file, permissionTree(options), {
    leave: entry => fs.chmodSync(entry.path, mode)
  });
}

export async function chown(file: string, options: ChownOptions = {}) {
  if (process.platform === 'win32') {
    await fsp.lstat(file);
    return;
  }
  await traverse(file, permissionTree(options), {
    leave: entry => fsp.chown(entry.path, options.uid ?? entry.stats.uid, options.gid ?? entry.stats.gid)
  });
}

export function chownSync(file: string, options: ChownOptions = {}) {
  if (process.platform === 'win32') {
    fs.lstatSync(file);
    return;
  }
  traverseSync(file, permissionTree(options), {
    leave: entry => fs.chownSync(entry.path, options.uid ?? entry.stats.uid, options.gid ?? entry.stats.gid)
  });
}
