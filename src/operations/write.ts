/**
 * Compare encoded content when requested, then choose direct or atomic output.
 * Callers handle serialization and pass the resolved destination path.
 */

import type fs from 'node:fs';
import path from 'node:path';
import { addAbortSignal, Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { FileSystemAdapter } from '../adapters/adapter';
import { atomicTargetMode, atomicWrite, atomicWriteSync } from '../internal/atomic-write';
import { finishWrite, finishWriteSync } from '../internal/finish-write';
import { openSync } from '../internal/open-sync';
import { ifPresentSync, ignoreMissing } from '../internal/paths';
import { writeAndClose, writeAndCloseSync } from '../internal/write-handle';
import { writeOptions } from '../internal/write-options';
import { isChunk, writeSource } from '../internal/write-source';
import type { WriteChunk, WriteData, WriteOptions, WriteResult } from '../types';
import { equals, equalsSync } from './content';

/** Avoid reading the target when its type or byte length rules out equality. */
function comparisonBytes(
  stats: fs.Stats | undefined,
  data: WriteChunk,
  encoding?: BufferEncoding
) {
  if (!stats?.isFile()) return undefined;

  const bytes = typeof data === 'string' ? Buffer.from(data, encoding) : data;
  return stats.size === bytes.byteLength ? bytes : undefined;
}

/** A producer may replace the destination while streaming. Check its type again before reading. */
async function matchesTarget(
  io: FileSystemAdapter,
  file: string,
  temporary: string,
  signal?: AbortSignal
) {
  const stats = await io.promises.lstat(file).catch(ignoreMissing);
  if (!stats) return false;

  atomicTargetMode(file, stats);
  return equals(io, file, temporary, signal ? { signal } : {});
}

/** Attach error handling to a Readable before validation can reject the write. */
export async function write(
  io: FileSystemAdapter,
  file: string,
  data: WriteData,
  options: WriteOptions = {}
): Promise<WriteResult> {
  if (!(data instanceof Readable)) return writeFile(io, file, data, options);

  return writeReadable<WriteChunk>(data, source => writeFile(io, file, source, options), options.signal);
}

/** Attach pipeline error handling even when a record writer transforms the source. */
export function writeReadable<T>(
  source: Readable,
  consume: (input: AsyncIterable<T>) => Promise<WriteResult>,
  signal?: AbortSignal
) {
  // Cancel a blocked source, but let the writer finish once publication has started.
  // Already aborted signals reach writeOptions with their original cancellation reason.
  if (signal && !signal.aborted) addAbortSignal(signal, source);
  return pipeline(source, consume);
}

/** Compare encoded content on request and publish atomic writes only after closing the file. */
async function writeFile(
  io: FileSystemAdapter,
  file: string,
  input: WriteData,
  options: WriteOptions
): Promise<WriteResult> {
  const { atomic, durable, parents, ifChanged, native } = writeOptions(io, file, options);
  const { signal, encoding } = native;
  const compareStream = ifChanged && !isChunk(input);
  if (compareStream && !atomic) {
    throw new TypeError('Streaming writes with ifChanged require atomic: true');
  }
  const data = writeSource(input, signal);

  // Publishing the root itself durably would require opening its parent for synchronization.
  if (parents && durable && io.boundary && io.durability === 'file-and-directory') {
    await io.promises.stat(io.boundary.root);
  }
  const firstCreated = parents
    ? await io.promises.mkdir(path.dirname(file), { recursive: true })
    : undefined;
  const output = { native, atomic, durable, firstCreated };

  let previous: number | undefined;
  if (atomic || ifChanged) {
    const stats = await (atomic ? io.promises.lstat(file) : io.promises.stat(file)).catch(ignoreMissing);
    if (atomic) previous = atomicTargetMode(file, stats, native.flag);

    const bytes = ifChanged && isChunk(data) && comparisonBytes(stats, data, encoding);
    if (bytes) {
      const current = await io.promises.readFile(file, { signal }).catch(ignoreMissing);
      if (current?.equals(bytes)) return 'unchanged';
    }
  }

  signal?.throwIfAborted();
  if (atomic) {
    const matches = compareStream
      ? (temporary: string) => matchesTarget(io, file, temporary, signal)
      : undefined;
    return atomicWrite(io, file, data, previous, output, matches);
  }

  if (durable) {
    const handle = await io.promises.open(file, native.flag ?? 'w', native.mode);
    await writeAndClose(file, handle, data, undefined, output);
    await finishWrite(io, file, output, 'written');
  }
  else await io.promises.writeFile(file, data, native);
  return 'written';
}

/** Keep the public blocking writer limited to a single text or binary chunk. */
export function writeSync(
  io: FileSystemAdapter,
  file: string,
  data: WriteChunk,
  options: WriteOptions = {}
): WriteResult {
  if (!isChunk(data)) throw new TypeError('Expected a string or Uint8Array');
  return writeFileSync(io, file, data, options);
}

/** Internal record writers can supply chunks incrementally through a single descriptor. */
export function writeFileSync(
  io: FileSystemAdapter,
  file: string,
  data: WriteChunk | Iterable<WriteChunk>,
  options: WriteOptions
): WriteResult {
  const { atomic, durable, parents, ifChanged, native } = writeOptions(io, file, options);
  const { signal, encoding } = native;
  const compareStream = ifChanged && !isChunk(data);
  if (compareStream && !atomic) {
    throw new TypeError('Streaming writes with ifChanged require atomic: true');
  }
  if (parents && durable && io.boundary && io.durability === 'file-and-directory') {
    io.fs.statSync(io.boundary.root);
  }
  const firstCreated = parents ? io.fs.mkdirSync(path.dirname(file), { recursive: true }) : undefined;
  const output = { native, atomic, durable, firstCreated };

  let previous: number | undefined;
  if (atomic || ifChanged) {
    const stat = atomic ? io.fs.lstatSync : io.fs.statSync;
    const stats = ifPresentSync(() => stat(file));
    if (atomic) previous = atomicTargetMode(file, stats, native.flag);

    const bytes = ifChanged && isChunk(data) && comparisonBytes(stats, data, encoding);
    if (bytes) {
      const current = ifPresentSync(() => io.fs.readFileSync(file));
      if (current?.equals(bytes)) return 'unchanged';
    }
  }

  /** Recheck the destination after the producer has finished. */
  function matches(temporary: string) {
    const stats = ifPresentSync(() => io.fs.lstatSync(file));
    if (!stats) return false;
    atomicTargetMode(file, stats);
    return equalsSync(io, file, temporary, signal ? { signal } : {});
  }

  /** Write each chunk before requesting the next one. */
  function writeTo(fd: number) {
    if (isChunk(data)) return io.fs.writeFileSync(fd, data, { encoding });
    for (const chunk of data) {
      signal?.throwIfAborted();
      io.fs.writeFileSync(fd, chunk, { encoding });
    }
    signal?.throwIfAborted();
  }

  signal?.throwIfAborted();
  if (atomic) {
    return atomicWriteSync(io, file, writeTo, previous, output, compareStream ? matches : undefined);
  }
  if (durable) {
    const fd = io.fs.openSync(file, native.flag ?? 'w', native.mode);
    writeAndCloseSync(io, file, fd, writeTo, undefined, output);
    finishWriteSync(io, file, output, 'written');
  }
  else if (isChunk(data)) io.fs.writeFileSync(file, data, native);
  else {
    using handle = openSync(io, file, native.flag ?? 'w', native.mode);
    writeTo(handle.fd);
  }
  return 'written';
}
