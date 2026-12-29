/**
 * Shares text options and incremental line decoding and opens file-backed Blobs.
 * Directory contexts resolve paths and handle whole-file reads.
 */

import { StringDecoder } from 'node:string_decoder';
import type { FileSystemAdapter } from '../adapters/adapter';
import { openSync } from '../internal/open-sync';
import type { OpenBlobOptions, ReadOptions } from '../types';

/** Pass only file opening and cancellation settings to a byte reader. */
export function bufferOptions({ flag, signal }: Omit<ReadOptions, 'encoding'> = {}) {
  return { flag, signal };
}

/** Accept an encoding shorthand or an options object and default text reads to UTF-8. */
export function textOptions(options: BufferEncoding | ReadOptions = 'utf8') {
  const { encoding, flag, signal } = typeof options === 'string' ? { encoding: options } : options;
  return { encoding: encoding ?? 'utf8', flag, signal };
}

/** Node.js 24.8 accepts directories and masks stat errors as ERR_INVALID_ARG_VALUE. */
export async function openBlob(
  io: FileSystemAdapter,
  file: string,
  { type, signal }: OpenBlobOptions = {}
) {
  signal?.throwIfAborted();
  const stats = await io.promises.stat(file);
  signal?.throwIfAborted();
  if (stats.isDirectory()) {
    throw Object.assign(new Error('Cannot open a directory as a Blob: ' + file), {
      code: 'EISDIR', path: file
    });
  }

  return io.fs.openAsBlob(file, { type });
}

/** Keep incomplete characters in the decoder and the unfinished line across reads. */
function lineReader(options?: BufferEncoding | ReadOptions) {
  const { encoding, flag = 'r', signal } = textOptions(options);
  signal?.throwIfAborted();
  const decoder = new StringDecoder(encoding);
  let partial = '';

  /** Scan only the new text. A CR can belong to the previous block. */
  function* lines(block: Buffer) {
    signal?.throwIfAborted();
    const text = block.length === 0 ? decoder.end() : decoder.write(block);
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
    if (block.length === 0 && partial) {
      yield partial;
      signal?.throwIfAborted();
    }
  }

  return { flag, signal, lines };
}

/** Reuse the buffer between reads. An empty final block flushes any partial line. */
export async function* readBlocks(
  io: FileSystemAdapter,
  file: string,
  flag: string,
  signal?: AbortSignal
) {
  const buffer = Buffer.allocUnsafe(64 * 1024);
  await using handle = await io.promises.open(file, flag);

  for (;;) {
    signal?.throwIfAborted();
    const { bytesRead } = await handle.read(buffer);
    signal?.throwIfAborted();
    yield buffer.subarray(0, bytesRead);
    if (bytesRead === 0) return;
  }
}

/** Close the descriptor on completion, early return or failure. */
export function* readBlocksSync(
  io: FileSystemAdapter,
  file: string,
  flag: string,
  signal?: AbortSignal
) {
  const buffer = Buffer.allocUnsafe(64 * 1024);
  using handle = openSync(io, file, flag);

  for (;;) {
    signal?.throwIfAborted();
    const length = io.fs.readSync(handle.fd, buffer);
    yield buffer.subarray(0, length);
    if (length === 0) return;
  }
}

/** Decode text on demand across block boundaries. */
export async function* readLines(
  io: FileSystemAdapter,
  file: string,
  options?: BufferEncoding | ReadOptions
) {
  const { flag, signal, lines } = lineReader(options);
  for await (const block of readBlocks(io, file, flag, signal)) yield* lines(block);
}

/** Apply the same decoder to blocking reads. */
export function* readLinesSync(
  io: FileSystemAdapter,
  file: string,
  options?: BufferEncoding | ReadOptions
) {
  const { flag, signal, lines } = lineReader(options);
  for (const block of readBlocksSync(io, file, flag, signal)) yield* lines(block);
}
