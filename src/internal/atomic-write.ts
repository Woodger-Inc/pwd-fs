/**
 * Replace a regular file through an exclusive sibling. Only remove a temporary
 * file after opening it successfully, and close it before rename on every platform.
 */

import { randomUUID } from 'node:crypto';
import type fs from 'node:fs';
import path from 'node:path';
import type { AdapterHandle, FileSystemAdapter } from '../adapters/adapter';
import type { WriteChunk, WriteData, WriteResult } from '../types';
import type { NativeWriteOptions } from './write-options';

/** Choose a sibling path so replacement stays on the destination filesystem. */
function temporaryName(file: string) {
  return path.join(path.dirname(file), '.pwd-fs-' + randomUUID() + '.tmp');
}

/** Allow atomic replacement only for a missing or regular file and retain existing rwx bits. */
export function atomicTargetMode(file: string, stats: fs.Stats | undefined) {
  if (!stats) return undefined;

  // Renaming a temporary file onto a link would replace the link itself.
  if (!stats.isFile()) {
    throw Object.assign(new Error('Atomic writes require a regular file: ' + file), {
      code: 'ERR_FS_ATOMIC_TARGET', path: file
    });
  }

  return stats.mode & 0o777;
}

/** Finish the temporary file and close its handle before the caller renames or removes it. */
async function writeAndClose(
  handle: AdapterHandle,
  data: WriteData,
  previous: number | undefined,
  { encoding, signal }: NativeWriteOptions
) {
  try {
    await handle.writeFile(data, { encoding, signal });
    if (previous !== undefined) await handle.chmod(previous);
  }
  finally {
    await handle.close();
  }
}

/** Restore the target mode on the temporary file and close the descriptor even on failure. */
function writeAndCloseSync(
  io: FileSystemAdapter,
  fd: number,
  data: WriteChunk,
  previous: number | undefined,
  encoding?: BufferEncoding
) {
  try {
    io.fs.writeFileSync(fd, data, { encoding });
    if (previous !== undefined) io.fs.fchmodSync(fd, previous);
  }
  finally {
    io.fs.closeSync(fd);
  }
}

/** Compare the closed file on request. Remove it on a match or any failure before publication. */
export async function atomicWrite(
  io: FileSystemAdapter,
  file: string,
  data: WriteData,
  previous: number | undefined,
  options: NativeWriteOptions,
  matches?: (temporary: string) => Promise<boolean>
): Promise<WriteResult> {
  const { mode, signal } = options;
  const temporary = temporaryName(file);
  const handle = await io.promises.open(temporary, 'wx', previous ?? mode);
  let published = false;

  try {
    await writeAndClose(handle, data, previous, options);

    signal?.throwIfAborted();
    if (matches) {
      const unchanged = await matches(temporary);
      signal?.throwIfAborted();
      if (unchanged) return 'unchanged';
    }

    await io.promises.rename(temporary, file);
    published = true;
    return 'written';
  }
  finally {
    if (!published) await io.promises.rm(temporary, { force: true });
  }
}

/** Keep synchronous replacement and cleanup in the same order as the async writer. */
export function atomicWriteSync(
  io: FileSystemAdapter,
  file: string,
  data: WriteChunk,
  previous: number | undefined,
  { mode, encoding, signal }: NativeWriteOptions
) {
  const temporary = temporaryName(file);
  const fd = io.fs.openSync(temporary, 'wx', previous ?? mode);

  try {
    writeAndCloseSync(io, fd, data, previous, encoding);

    signal?.throwIfAborted();
    io.fs.renameSync(temporary, file);
  }
  catch (reason) {
    io.fs.rmSync(temporary, { force: true });
    throw reason;
  }
}
