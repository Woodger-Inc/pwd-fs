import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

/** Only use around the filesystem call, never around user code. */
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

export function isMissing(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

export function contains(parent: string, entry: string) {
  const relative = path.relative(parent, entry);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

// Paths passed here are absolute. Resolve aliases in the existing prefix
// before creating anything under a missing directory.
export async function realpathWithMissing(file: string) {
  let current = file;
  for (;;) {
    try {
      const resolved = await fsp.realpath(current);
      return path.join(resolved, path.relative(current, file));
    }
    catch (reason) {
      const parent = path.dirname(current);
      if (parent === current || !isMissing(reason)) throw reason;
      current = parent;
    }
  }
}

export function realpathWithMissingSync(file: string) {
  let current = file;
  for (;;) {
    try {
      const resolved = fs.realpathSync(current);
      return path.join(resolved, path.relative(current, file));
    }
    catch (reason) {
      const parent = path.dirname(current);
      if (parent === current || !isMissing(reason)) throw reason;
      current = parent;
    }
  }
}
