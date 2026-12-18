import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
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

export async function mkdir(dir: string, { umask }: MkdirOptions = {}) {
  if (umask === undefined) {
    await fsp.mkdir(dir, { recursive: true });
    return;
  }
  const mode = 0o777 & ~umask;
  const first = await fsp.mkdir(dir, { recursive: true, mode: process.platform === 'win32' ? mode : 0o700 });
  for (const created of createdDirectories(dir, first)) {
    await fsp.chmod(created, mode);
  }
}

export function mkdirSync(dir: string, { umask }: MkdirOptions = {}) {
  if (umask === undefined) {
    fs.mkdirSync(dir, { recursive: true });
    return;
  }
  const mode = 0o777 & ~umask;
  const first = fs.mkdirSync(dir, { recursive: true, mode: process.platform === 'win32' ? mode : 0o700 });
  for (const created of createdDirectories(dir, first)) {
    fs.chmodSync(created, mode);
  }
}
