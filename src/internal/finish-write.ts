/** Finish publication even if cancellation arrives after the destination becomes visible. */

import { constants } from 'node:fs';
import path from 'node:path';
import type { FileSystemAdapter } from '../adapters/adapter';
import type { WriteResult } from '../types';
import { WriteFinalizationError } from '../write-finalization-error';
import { openSync } from './open-sync';
import { contains } from './paths';
import type { OutputOptions } from './write-options';

// If another process replaces a directory, never open a regular file or wait on a FIFO.
const directoryFlags = constants.O_RDONLY | constants.O_DIRECTORY;

/** Persist each new name by syncing its containing directory, deepest first. */
function* directories(file: string, firstCreated?: string) {
  let dir = path.dirname(file);
  yield dir;
  if (!firstCreated) return;
  const last = path.dirname(firstCreated);
  while (dir !== last && dir !== path.dirname(dir)) {
    dir = path.dirname(dir);
    yield dir;
  }
}

/** A failed cleanup after linking must not prevent the directory flush. */
export async function finishWrite(
  io: FileSystemAdapter,
  file: string,
  { atomic, durable, firstCreated }: OutputOptions,
  result: WriteResult | undefined,
  temporary?: string
) {
  let cleanupError: WriteFinalizationError | undefined;
  if (temporary) {
    try {
      await io.promises.rm(temporary, { force: true });
    }
    catch (cause) {
      // An absent result means a primary write or publication error is already in flight.
      if (result) cleanupError = new WriteFinalizationError(file, 'cleanup', result === 'written', cause);
    }
  }
  if (durable && result === 'written' && io.durability === 'file-and-directory') {
    try {
      // Direct writes can create a file through a dangling symlink in a different directory.
      let target = atomic || firstCreated ? file : await io.promises.realpath(file);
      // An alias above the root (such as /var on macOS) can change the canonical prefix.
      if (io.boundary && !contains(io.boundary.root, target)) {
        const root = io.boundary.root;
        target = path.join(root, path.relative(await io.promises.realpath(root), target));
      }
      for (const dir of directories(target, firstCreated)) {
        await using handle = await io.promises.open(dir, directoryFlags);
        await handle.sync();
      }
    }
    catch (cause) {
      throw new WriteFinalizationError(file, 'directory-sync', true, cause, cleanupError);
    }
  }
  if (cleanupError) throw cleanupError;
}

/** Keep the original cause and the destination path even when an ancestor fails to sync. */
export function finishWriteSync(
  io: FileSystemAdapter,
  file: string,
  { atomic, durable, firstCreated }: OutputOptions,
  result: WriteResult | undefined,
  temporary?: string
) {
  let cleanupError: WriteFinalizationError | undefined;
  if (temporary) {
    try {
      io.fs.rmSync(temporary, { force: true });
    }
    catch (cause) {
      if (result) cleanupError = new WriteFinalizationError(file, 'cleanup', result === 'written', cause);
    }
  }
  if (durable && result === 'written' && io.durability === 'file-and-directory') {
    try {
      let target = atomic || firstCreated ? file : io.fs.realpathSync(file);
      if (io.boundary && !contains(io.boundary.root, target)) {
        const root = io.boundary.root;
        target = path.join(root, path.relative(io.fs.realpathSync(root), target));
      }
      for (const dir of directories(target, firstCreated)) {
        using handle = openSync(io, dir, directoryFlags);
        io.fs.fsyncSync(handle.fd);
      }
    }
    catch (cause) {
      throw new WriteFinalizationError(file, 'directory-sync', true, cause, cleanupError);
    }
  }
  if (cleanupError) throw cleanupError;
}
