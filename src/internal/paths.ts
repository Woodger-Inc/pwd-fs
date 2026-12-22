/**
 * Provides shared path checks, missing-entry handling and resolution of existing
 * path prefixes. Callers supply the working directory and decide which operations
 * are permitted on the resolved paths.
 */

import path from 'node:path';
import type { FileSystemAdapter } from '../adapters/adapter';

/** Build a temporary name prefix directly inside the requested directory. */
export function temporaryPrefix(
  pwd: string,
  prefix = 'pwd-fs-',
  kind: 'directory' | 'file' = 'directory'
) {
  // A prefix is a name fragment. Resolving an empty string or '..' could create a sibling of pwd.
  if (
    !prefix
    || prefix === '.'
    || prefix === '..'
    || path.win32.basename(prefix) !== prefix
    || prefix.includes('\0')
    // A colon can select an alternate data stream on Windows.
    || (kind === 'file' && prefix.includes(':'))
  ) {
    throw new TypeError(`Expected a non-empty temporary ${kind} prefix without path components`);
  }

  return path.join(pwd, prefix);
}

/** Convert ENOENT from filesystem calls to undefined. Never wrap user callbacks. */
export function ignoreMissing(reason: unknown) {
  if (!isMissing(reason)) throw reason;
  return undefined;
}

// statSync with throwIfNoEntry: false can also hide ENOTDIR on newer Node versions.
export function ifPresentSync<T>(operation: () => T) {
  try {
    return operation();
  }
  catch (reason) {
    return ignoreMissing(reason);
  }
}

/** Only a missing path or target can be treated as absent by optional operations. */
export function isMissing(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

/** Compare paths lexically, including equality and respecting volume boundaries. */
export function contains(parent: string, entry: string) {
  const relative = path.relative(parent, entry);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

// Paths passed here are absolute. Resolve aliases in the existing prefix
// before creating anything under a missing directory.
export async function realpathWithMissing(io: FileSystemAdapter, file: string) {
  let current = file;

  for (;;) {
    try {
      const resolved = await io.promises.realpath(current);
      return path.join(resolved, path.relative(current, file));
    }
    catch (reason) {
      const parent = path.dirname(current);
      if (parent === current || !isMissing(reason)) throw reason;

      current = parent;
    }
  }
}

/** Resolve the longest existing prefix and append the missing components unchanged. */
export function realpathWithMissingSync(io: FileSystemAdapter, file: string) {
  let current = file;

  for (;;) {
    try {
      const resolved = io.fs.realpathSync(current);
      return path.join(resolved, path.relative(current, file));
    }
    catch (reason) {
      const parent = path.dirname(current);
      if (parent === current || !isMissing(reason)) throw reason;

      current = parent;
    }
  }
}
