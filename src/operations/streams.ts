/**
 * Open native streams at resolved paths. Select only supported settings so
 * callers cannot substitute a descriptor or disable automatic closure.
 */

import type { FileSystemAdapter } from '../adapters/adapter';
import type { ReadStreamOptions, WriteStreamOptions } from '../types';

/** Keep the same buffer limits on both sides of a pipeline. */
function streamOptions(options: ReadStreamOptions | WriteStreamOptions) {
  const { start, encoding, highWaterMark, signal } = options;

  // A zero threshold can stall async iteration on Node.js 24.
  if (highWaterMark !== undefined && (!Number.isSafeInteger(highWaterMark) || highWaterMark < 1)) {
    throw new RangeError('highWaterMark must be a positive safe integer');
  }

  return { start, encoding, highWaterMark, signal };
}

/** Open for reading with an optional inclusive end offset. */
export function createReadStream(
  io: FileSystemAdapter,
  file: string,
  options: BufferEncoding | ReadStreamOptions = {}
) {
  const settings = typeof options === 'string' ? { encoding: options } : options;
  return io.fs.createReadStream(file, { ...streamOptions(settings), end: settings.end });
}

/** Check cancellation before Node.js can open and truncate the destination. */
export function createWriteStream(
  io: FileSystemAdapter,
  file: string,
  options: BufferEncoding | WriteStreamOptions = {}
) {
  const settings = typeof options === 'string' ? { encoding: options } : options;
  const native = streamOptions(settings);
  native.signal?.throwIfAborted();

  return io.fs.createWriteStream(file, { ...native, flags: settings.flag, mode: settings.mode });
}
