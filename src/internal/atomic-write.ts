/**
 * Publish a closed sibling by renaming it for replacement or linking it for
 * exclusive creation. Only clean up a temporary name we successfully opened.
 */

import { randomUUID } from 'node:crypto';
import type fs from 'node:fs';
import path from 'node:path';
import type { AdapterHandle, FileSystemAdapter } from '../adapters/adapter';
import type { WriteData, WriteResult } from '../types';
import { WriteFinalizationError } from '../write-finalization-error';
import type { NativeWriteOptions } from './write-options';

/** Choose a sibling path so replacement stays on the destination filesystem. */
function temporaryName(file: string) {
  return path.join(path.dirname(file), '.pwd-fs-' + randomUUID() + '.tmp');
}

/** Reject known conflicts before consuming a source. The final link still enforces exclusivity. */
export function atomicTargetMode(file: string, stats: fs.Stats | undefined, flag?: string) {
  if (!stats) return undefined;
  if (flag === 'wx') {
    throw Object.assign(new Error('File already exists: ' + file), { code: 'EEXIST', path: file });
  }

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

/** Preserve a failed write or publication as the primary error if cleanup also fails. */
function cleanupFailed(file: string, result: WriteResult | undefined, cause: unknown) {
  if (result) throw new WriteFinalizationError(file, 'cleanup', result === 'written', cause);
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
  let result: WriteResult | undefined;

  try {
    await writeAndClose(handle, data, previous, options);

    signal?.throwIfAborted();
    if (matches) {
      const unchanged = await matches(temporary);
      signal?.throwIfAborted();
      if (unchanged) {
        result = 'unchanged';
        return result;
      }
    }

    if (options.flag === 'wx') await io.promises.link(temporary, file);
    else await io.promises.rename(temporary, file);
    result = 'written';
    return result;
  }
  finally {
    if (result !== 'written' || options.flag === 'wx') {
      try {
        await io.promises.rm(temporary, { force: true });
      }
      catch (cause) {
        cleanupFailed(file, result, cause);
      }
    }
  }
}

/** Keep synchronous replacement and cleanup in the same order as the async writer. */
export function atomicWriteSync(
  io: FileSystemAdapter,
  file: string,
  write: (fd: number) => void,
  previous: number | undefined,
  { mode, signal, flag }: NativeWriteOptions,
  matches?: (temporary: string) => boolean
): WriteResult {
  const temporary = temporaryName(file);
  const fd = io.fs.openSync(temporary, 'wx', previous ?? mode);
  let result: WriteResult | undefined;

  try {
    try {
      write(fd);
      if (previous !== undefined) io.fs.fchmodSync(fd, previous);
    }
    finally {
      io.fs.closeSync(fd);
    }

    signal?.throwIfAborted();
    if (matches?.(temporary)) {
      result = 'unchanged';
      return result;
    }
    signal?.throwIfAborted();
    if (flag === 'wx') io.fs.linkSync(temporary, file);
    else io.fs.renameSync(temporary, file);
    result = 'written';
    return result;
  }
  finally {
    if (result !== 'written' || flag === 'wx') {
      try {
        io.fs.rmSync(temporary, { force: true });
      }
      catch (cause) {
        cleanupFailed(file, result, cause);
      }
    }
  }
}
