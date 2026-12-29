/** Finish the open file before publishing a staged write or syncing a direct write's parent. */

import type { AdapterHandle, FileSystemAdapter } from '../adapters/adapter';
import type { WriteData } from '../types';
import { WriteFinalizationError } from '../write-finalization-error';
import type { OutputOptions } from './write-options';

/** Never replace a write or sync failure with a secondary close error. */
function closeFailed(file: string, options: OutputOptions, complete: boolean, cause: unknown) {
  if (!complete) return;
  if (!options.durable) throw cause;
  throw new WriteFinalizationError(file, 'close', !options.atomic, cause);
}

/** Flush the descriptor that received the bytes, including any restored mode bits. */
export async function writeAndClose(
  file: string,
  handle: AdapterHandle,
  data: WriteData,
  previous: number | undefined,
  options: OutputOptions
) {
  const { encoding, signal } = options.native;
  let complete = false;
  try {
    await handle.writeFile(data, { encoding, signal });
    if (previous !== undefined) await handle.chmod(previous);
    if (options.durable) {
      if (options.atomic) signal?.throwIfAborted();
      try {
        await handle.sync();
      }
      catch (cause) {
        throw new WriteFinalizationError(file, 'file-sync', !options.atomic, cause);
      }
    }
    complete = true;
  }
  finally {
    try {
      await handle.close();
    }
    catch (cause) {
      closeFailed(file, options, complete, cause);
    }
  }
}

/** Keep synchronous producers on a single descriptor through the final flush. */
export function writeAndCloseSync(
  io: FileSystemAdapter,
  file: string,
  fd: number,
  write: (fd: number) => void,
  previous: number | undefined,
  options: OutputOptions
) {
  let complete = false;
  try {
    write(fd);
    if (previous !== undefined) io.fs.fchmodSync(fd, previous);
    if (options.durable) {
      if (options.atomic) options.native.signal?.throwIfAborted();
      try {
        io.fs.fsyncSync(fd);
      }
      catch (cause) {
        throw new WriteFinalizationError(file, 'file-sync', !options.atomic, cause);
      }
    }
    complete = true;
  }
  finally {
    try {
      io.fs.closeSync(fd);
    }
    catch (cause) {
      closeFailed(file, options, complete, cause);
    }
  }
}
