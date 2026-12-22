/**
 * Runs Node.js glob queries relative to a directory context and filters the
 * returned entries by type. Node.js controls pattern matching and traversal,
 * including how the search treats dotfiles and directory links.
 */

import type { Dirent, GlobOptionsWithFileTypes } from 'node:fs';
import path from 'node:path';
import type { FileSystemAdapter } from '../adapters/adapter';
import { exclusionPatterns } from '../internal/exclude';
import { entryType } from '../internal/traversal';
import type { GlobOptions } from '../types';

/** Validate cancellation and type before asking Node.js for directory entries. */
function settings(pwd: string, { type, exclude, signal }: GlobOptions): GlobOptionsWithFileTypes {
  signal?.throwIfAborted();
  if (type !== undefined && !['file', 'directory', 'symlink', 'other'].includes(type)) {
    throw new TypeError('Unknown glob entry type');
  }

  return { cwd: pwd, withFileTypes: true, exclude: exclusionPatterns(exclude) };
}

/** Express a native match relative to the context, using a dot for the context itself. */
function relativePath(pwd: string, entry: Dirent) {
  return path.relative(pwd, path.resolve(pwd, entry.parentPath, entry.name)) || '.';
}

/** Yield matches lazily and check cancellation even when the query yields no entries. */
export async function* glob(
  io: FileSystemAdapter,
  pwd: string,
  pattern: string | readonly string[],
  options: GlobOptions = {}
) {
  const { type, signal } = options;

  for await (const entry of io.promises.glob(pattern, settings(pwd, options))) {
    signal?.throwIfAborted();
    if (type !== undefined && entryType(entry) !== type) continue;

    yield relativePath(pwd, entry);
    signal?.throwIfAborted();
  }

  signal?.throwIfAborted();
}

/** Collect the filtered paths in native enumeration order. */
export function globSync(
  io: FileSystemAdapter,
  pwd: string,
  pattern: string | readonly string[],
  options: GlobOptions = {}
) {
  const { type } = options;
  const matches: string[] = [];

  for (const entry of io.fs.globSync(pattern, settings(pwd, options))) {
    if (type === undefined || entryType(entry) === type) matches.push(relativePath(pwd, entry));
  }

  return matches;
}
