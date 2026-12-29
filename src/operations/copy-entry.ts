/**
 * Creates files, directories and links with platform-specific permissions. This module
 * owns file handles and incomplete file cleanup. The tree copy controls filters,
 * link handling, replacement and final directory modes.
 */

import { constants } from 'node:fs';
import type fs from 'node:fs';
import type { FileSystemAdapter } from '../adapters/adapter';
import { openSync } from '../internal/open-sync';
import { ignoreMissing } from '../internal/paths';
import type { Entry } from '../internal/traversal';

/** Restrict the requested mode to source rwx bits allowed by the optional mask. */
export function copyMode(entry: Entry, umask = 0) {
  return Number(entry.stats.mode) & 0o777 & ~umask;
}

// Let the OS apply its creation mask. Reading process.umask() would temporarily
// change the mask for every thread. Populate directories with owner access,
// then restore the effective source permissions in the traversal's leave step.
export async function createDirectory(
  io: FileSystemAdapter,
  entry: Entry,
  dest: string,
  umask?: number
) {
  const mode = copyMode(entry, umask);
  await io.promises.mkdir(dest, { mode: umask === undefined ? mode : 0o700 });

  const created = (await io.promises.lstat(dest)).mode & 0o777;
  if (created !== 0o700) await io.promises.chmod(dest, 0o700);

  return umask === undefined ? mode & created : mode;
}

/** Reserve owner access for population and return the mode to apply after visiting children. */
export function createDirectorySync(
  io: FileSystemAdapter,
  entry: Entry,
  dest: string,
  umask?: number
) {
  const mode = copyMode(entry, umask);
  io.fs.mkdirSync(dest, { mode: umask === undefined ? mode : 0o700 });

  const created = io.fs.lstatSync(dest).mode & 0o777;
  if (created !== 0o700) io.fs.chmodSync(dest, 0o700);

  return umask === undefined ? mode & created : mode;
}

// copyFile can restore the source permissions independently of the process
// umask. Open exclusively with the requested mode before writing any data.
export async function copyFile(io: FileSystemAdapter, entry: Entry, dest: string, umask?: number) {
  if (process.platform === 'win32' || !entry.stats.isFile()) {
    await io.promises.copyFile(entry.path, dest, constants.COPYFILE_EXCL);
    if (umask !== undefined && process.platform === 'win32') await io.promises.chmod(dest, 0o666 & ~umask);
    return;
  }

  await using source = await io.promises.open(entry.path, 'r');
  // A filter can change the source between traversal and opening the file.
  const mode = copyMode(entry, umask) & (await source.stat()).mode;
  const target = await io.promises.open(dest, 'wx', mode);

  try {
    await using output = target;
    await output.writeFile(source.createReadStream({ autoClose: false }));
    if (umask !== undefined) await output.chmod(mode);
  }
  catch (reason) {
    await io.promises.rm(dest, { force: true });
    throw reason;
  }
}

/** Move bytes between open descriptors without loading the full source into memory. */
export function copyBlocksSync(io: FileSystemAdapter, source: number, target: number, signal?: AbortSignal) {
  const buffer = Buffer.allocUnsafe(64 * 1024);
  for (;;) {
    signal?.throwIfAborted();
    const length = io.fs.readSync(source, buffer);
    if (length === 0) break;
    io.fs.writeFileSync(target, buffer.subarray(0, length));
  }
}

/** Copy in bounded chunks on POSIX and remove only destinations created by this transfer. */
export function copyFileSync(io: FileSystemAdapter, entry: Entry, dest: string, umask?: number) {
  if (process.platform === 'win32' || !entry.stats.isFile()) {
    io.fs.copyFileSync(entry.path, dest, constants.COPYFILE_EXCL);
    if (umask !== undefined && process.platform === 'win32') io.fs.chmodSync(dest, 0o666 & ~umask);
    return;
  }

  using source = openSync(io, entry.path, 'r');
  const mode = copyMode(entry, umask) & io.fs.fstatSync(source.fd).mode;
  const target = openSync(io, dest, 'wx', mode);

  try {
    using output = target;
    copyBlocksSync(io, source.fd, output.fd);
    if (umask !== undefined) io.fs.fchmodSync(output.fd, mode);
  }
  catch (reason) {
    io.fs.rmSync(dest, { force: true });
    throw reason;
  }
}

/** Use a Windows junction only for an existing directory target. */
function linkType(stats: fs.Stats | undefined): fs.symlink.Type {
  return stats?.isDirectory() ? 'junction' : 'file';
}

/** Preserve the stored target text even if the original link no longer resolves. */
export async function copyLink(io: FileSystemAdapter, src: string, dest: string) {
  const value = await io.promises.readlink(src);
  let type: fs.symlink.Type | undefined;

  if (process.platform === 'win32') {
    type = linkType(await io.promises.stat(src).catch(ignoreMissing));
  }

  await io.promises.symlink(value, dest, type);
}

/** Copy a link without requiring its target to exist on POSIX. */
export function copyLinkSync(io: FileSystemAdapter, src: string, dest: string) {
  const type = process.platform === 'win32'
    ? linkType(io.fs.statSync(src, { throwIfNoEntry: false }))
    : undefined;

  io.fs.symlinkSync(io.fs.readlinkSync(src), dest, type);
}
