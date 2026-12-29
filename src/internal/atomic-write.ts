/**
 * Publish a closed sibling by renaming it for replacement or linking it for
 * exclusive creation. Only clean up a temporary name we successfully opened.
 */

import { randomUUID } from 'node:crypto';
import type fs from 'node:fs';
import path from 'node:path';
import type { FileSystemAdapter } from '../adapters/adapter';
import type { WriteData, WriteResult } from '../types';
import { finishWrite, finishWriteSync } from './finish-write';
import { writeAndClose, writeAndCloseSync } from './write-handle';
import type { OutputOptions } from './write-options';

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

/** Compare the closed file on request. Remove it on a match or any failure before publication. */
export async function atomicWrite(
  io: FileSystemAdapter,
  file: string,
  data: WriteData,
  previous: number | undefined,
  options: OutputOptions,
  matches?: (temporary: string) => Promise<boolean>
): Promise<WriteResult> {
  const { mode, signal, flag } = options.native;
  const temporary = temporaryName(file);
  const handle = await io.promises.open(temporary, 'wx', previous ?? mode);
  let result: WriteResult | undefined;

  try {
    await writeAndClose(file, handle, data, previous, options);

    signal?.throwIfAborted();
    if (matches) {
      const unchanged = await matches(temporary);
      signal?.throwIfAborted();
      if (unchanged) {
        result = 'unchanged';
        return result;
      }
    }

    if (flag === 'wx') await io.promises.link(temporary, file);
    else await io.promises.rename(temporary, file);
    result = 'written';
    return result;
  }
  finally {
    const cleanup = result === 'written' && flag !== 'wx' ? undefined : temporary;
    await finishWrite(io, file, options, result, cleanup);
  }
}

/** Keep synchronous replacement and cleanup in the same order as the async writer. */
export function atomicWriteSync(
  io: FileSystemAdapter,
  file: string,
  write: (fd: number) => void,
  previous: number | undefined,
  options: OutputOptions,
  matches?: (temporary: string) => boolean
): WriteResult {
  const { mode, signal, flag } = options.native;
  const temporary = temporaryName(file);
  const fd = io.fs.openSync(temporary, 'wx', previous ?? mode);
  let result: WriteResult | undefined;

  try {
    writeAndCloseSync(io, file, fd, write, previous, options);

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
    const cleanup = result === 'written' && flag !== 'wx' ? undefined : temporary;
    finishWriteSync(io, file, options, result, cleanup);
  }
}
