/**
 * Creates missing directories recursively and applies explicit masks only to
 * directories created by this call. The calling context resolves the path.
 * Copies manage their own modes while populating a destination tree.
 */

import path from 'node:path';
import type { FileSystemAdapter } from '../adapters/adapter';
import type { MkdirOptions } from '../types';

// Set restrictive modes bottom-up, stopping at the first directory we created.
function* createdDirectories(dir: string, first: string | undefined) {
  if (!first || process.platform === 'win32') return;

  let current = Buffer.from(dir).toString();
  while (current.startsWith(first + path.sep)) {
    yield current;
    current = path.dirname(current);
  }
  yield first;
}

/** Leave existing parents untouched and use native creation rules unless a mask is supplied. */
export async function mkdir(io: FileSystemAdapter, dir: string, { umask }: MkdirOptions = {}) {
  if (umask === undefined) {
    await io.promises.mkdir(dir, { recursive: true });
    return;
  }

  const mode = 0o777 & ~umask;
  const first = await io.promises.mkdir(dir, {
    recursive: true,
    mode: process.platform === 'win32' ? mode : 0o700
  });

  for (const created of createdDirectories(dir, first)) {
    await io.promises.chmod(created, mode);
  }
}

/** Apply an explicit mask from the innermost new directory back to the first created parent. */
export function mkdirSync(io: FileSystemAdapter, dir: string, { umask }: MkdirOptions = {}) {
  if (umask === undefined) {
    io.fs.mkdirSync(dir, { recursive: true });
    return;
  }

  const mode = 0o777 & ~umask;
  const first = io.fs.mkdirSync(dir, {
    recursive: true,
    mode: process.platform === 'win32' ? mode : 0o700
  });

  for (const created of createdDirectories(dir, first)) {
    io.fs.chmodSync(created, mode);
  }
}
