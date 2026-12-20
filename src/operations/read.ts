/**
 * Shares text options and incremental line decoding and opens streams and file-backed Blobs.
 * Directory contexts resolve paths and handle whole-file reads.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { StringDecoder } from 'node:string_decoder';
import type { OpenBlobOptions, ReadOptions, ReadStreamOptions } from '../types';

/** Pass only file opening and cancellation settings to a byte reader. */
export function bufferOptions({ flag, signal }: Omit<ReadOptions, 'encoding'> = {}) {
  return { flag, signal };
}

/** Accept an encoding shorthand or an options object and default text reads to UTF-8. */
export function textOptions(options: BufferEncoding | ReadOptions = 'utf8') {
  const { encoding, flag, signal } = typeof options === 'string' ? { encoding: options } : options;
  return { encoding: encoding ?? 'utf8', flag, signal };
}

/** Open the resolved path read-only and let the stream own its file descriptor. */
export function createReadStream(file: string, options: BufferEncoding | ReadStreamOptions = {}) {
  const { start, end, encoding, highWaterMark, signal } =
    typeof options === 'string' ? { encoding: options } : options;

  // A zero threshold can stall async iteration on Node.js 24.
  if (highWaterMark !== undefined && (!Number.isSafeInteger(highWaterMark) || highWaterMark < 1)) {
    throw new RangeError('highWaterMark must be a positive safe integer');
  }

  return fs.createReadStream(file, { start, end, encoding, highWaterMark, signal });
}

/** Node.js 24.8 accepts directories and masks stat errors as ERR_INVALID_ARG_VALUE. */
export async function openBlob(file: string, { type, signal }: OpenBlobOptions = {}) {
  signal?.throwIfAborted();
  const stats = await fsp.stat(file);
  signal?.throwIfAborted();
  if (stats.isDirectory()) {
    throw Object.assign(new Error('Cannot open a directory as a Blob: ' + file), {
      code: 'EISDIR', path: file
    });
  }

  return fs.openAsBlob(file, { type });
}

/** Keep incomplete characters in the decoder and the unfinished line across reads. */
function lineReader(options?: BufferEncoding | ReadOptions) {
  const { encoding, flag = 'r', signal } = textOptions(options);
  signal?.throwIfAborted();
  const decoder = new StringDecoder(encoding);
  const buffer = Buffer.allocUnsafe(64 * 1024);
  let partial = '';

  /** Scan only the new text. A CR can belong to the previous block. */
  function* lines(length: number) {
    signal?.throwIfAborted();
    const text = length === 0 ? decoder.end() : decoder.write(buffer.subarray(0, length));
    let start = 0;

    for (;;) {
      const end = text.indexOf('\n', start);
      if (end === -1) break;

      const line = partial + text.slice(start, end);
      partial = '';
      start = end + 1;
      yield line.endsWith('\r') ? line.slice(0, -1) : line;
      signal?.throwIfAborted();
    }

    partial += text.slice(start);
    if (length === 0 && partial) {
      yield partial;
      signal?.throwIfAborted();
    }
  }

  return { buffer, flag, signal, lines };
}

/** Read on demand and dispose of the handle even when the caller breaks out of the loop. */
export async function* readLines(file: string, options?: BufferEncoding | ReadOptions) {
  const { buffer, flag, signal, lines } = lineReader(options);
  await using handle = await fsp.open(file, flag);

  for (;;) {
    signal?.throwIfAborted();
    const { bytesRead } = await handle.read(buffer);
    yield* lines(bytesRead);
    if (bytesRead === 0) return;
  }
}

/** Close the blocking descriptor on completion, early return or failure. */
export function* readLinesSync(file: string, options?: BufferEncoding | ReadOptions) {
  const { buffer, flag, lines } = lineReader(options);
  const fd = fs.openSync(file, flag);

  try {
    for (;;) {
      const length = fs.readSync(fd, buffer);
      yield* lines(length);
      if (length === 0) return;
    }
  }
  finally {
    fs.closeSync(fd);
  }
}
