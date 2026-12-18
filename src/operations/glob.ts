import fs, { type Dirent, type GlobOptionsWithFileTypes } from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { exclusionPatterns } from '../internal/exclude';
import { entryType } from '../internal/traversal';
import type { GlobOptions } from '../types';

function settings(pwd: string, { type, exclude, signal }: GlobOptions): GlobOptionsWithFileTypes {
  signal?.throwIfAborted();
  if (type !== undefined && !['file', 'directory', 'symlink', 'other'].includes(type)) {
    throw new TypeError('Unknown glob entry type');
  }
  return { cwd: pwd, withFileTypes: true, exclude: exclusionPatterns(exclude) };
}

function relativePath(pwd: string, entry: Dirent) {
  return path.relative(pwd, path.resolve(pwd, entry.parentPath, entry.name)) || '.';
}

export async function* glob(pwd: string, pattern: string | readonly string[], options: GlobOptions = {}) {
  const { type, signal } = options;
  for await (const entry of fsp.glob(pattern, settings(pwd, options))) {
    signal?.throwIfAborted();
    if (type !== undefined && entryType(entry) !== type) continue;
    yield relativePath(pwd, entry);
    signal?.throwIfAborted();
  }
  signal?.throwIfAborted();
}

export function globSync(pwd: string, pattern: string | readonly string[], options: GlobOptions = {}) {
  const { type } = options;
  const matches: string[] = [];
  for (const entry of fs.globSync(pattern, settings(pwd, options))) {
    if (type === undefined || entryType(entry) === type) matches.push(relativePath(pwd, entry));
  }
  return matches;
}
