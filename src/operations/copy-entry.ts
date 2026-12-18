/**
 * Creates individual files and directories with bounded permissions. This module
 * owns file handles and incomplete file cleanup. The tree copy controls filters,
 * link handling, replacement and final directory modes.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import type { Entry } from '../internal/traversal';

/** Restrict the requested mode to source rwx bits allowed by the optional mask. */
function copyMode(entry: Entry, umask = 0) {
  return Number(entry.stats.mode) & 0o777 & ~umask;
}

// Let the OS apply its creation mask. Reading process.umask() would temporarily
// change the mask for every thread. Populate directories with owner access,
// then restore the effective source permissions in the traversal's leave step.
export async function createDirectory(entry: Entry, dest: string, umask?: number) {
  const mode = copyMode(entry, umask);
  await fsp.mkdir(dest, { mode: umask === undefined ? mode : 0o700 });

  const created = (await fsp.lstat(dest)).mode & 0o777;
  if (created !== 0o700) await fsp.chmod(dest, 0o700);

  return umask === undefined ? mode & created : mode;
}

/** Reserve owner access for population and return the mode to apply after visiting children. */
export function createDirectorySync(entry: Entry, dest: string, umask?: number) {
  const mode = copyMode(entry, umask);
  fs.mkdirSync(dest, { mode: umask === undefined ? mode : 0o700 });

  const created = fs.lstatSync(dest).mode & 0o777;
  if (created !== 0o700) fs.chmodSync(dest, 0o700);

  return umask === undefined ? mode & created : mode;
}

// copyFile can restore the source permissions independently of the process
// umask. Open exclusively with the requested mode before writing any data.
export async function copyFile(entry: Entry, dest: string, umask?: number) {
  if (process.platform === 'win32' || !entry.stats.isFile()) {
    await fsp.copyFile(entry.path, dest, fs.constants.COPYFILE_EXCL);
    if (umask !== undefined && process.platform === 'win32') await fsp.chmod(dest, 0o666 & ~umask);
    return;
  }

  await using source = await fsp.open(entry.path, 'r');
  // A filter can change the source between traversal and opening the file.
  const mode = copyMode(entry, umask) & (await source.stat()).mode;
  const target = await fsp.open(dest, 'wx', mode);

  try {
    await using output = target;
    await output.writeFile(source.createReadStream({ autoClose: false }));
    if (umask !== undefined) await output.chmod(mode);
  }
  catch (reason) {
    await fsp.rm(dest, { force: true });
    throw reason;
  }
}

/** Tie the descriptor to its using scope, including failures during a buffer transfer. */
function openSync(file: string, flags: string, mode?: number) {
  const fd = fs.openSync(file, flags, mode);

  return {
    fd,
    /** Close the descriptor when its owning scope exits, before removing a partial copy. */
    [Symbol.dispose]: () => fs.closeSync(fd)
  };
}

/** Copy in bounded chunks on POSIX and remove only destinations created by this transfer. */
export function copyFileSync(entry: Entry, dest: string, umask?: number) {
  if (process.platform === 'win32' || !entry.stats.isFile()) {
    fs.copyFileSync(entry.path, dest, fs.constants.COPYFILE_EXCL);
    if (umask !== undefined && process.platform === 'win32') fs.chmodSync(dest, 0o666 & ~umask);
    return;
  }

  using source = openSync(entry.path, 'r');
  const mode = copyMode(entry, umask) & fs.fstatSync(source.fd).mode;
  const target = openSync(dest, 'wx', mode);

  try {
    using output = target;
    const buffer = Buffer.allocUnsafe(64 * 1024);

    for (;;) {
      const length = fs.readSync(source.fd, buffer);
      if (length === 0) break;
      fs.writeFileSync(output.fd, buffer.subarray(0, length));
    }

    if (umask !== undefined) fs.fchmodSync(output.fd, mode);
  }
  catch (reason) {
    fs.rmSync(dest, { force: true });
    throw reason;
  }
}
