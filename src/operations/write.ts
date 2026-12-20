/**
 * Writes encoded text or bytes to a resolved path and owns conditional writes,
 * temporary file cleanup and atomic replacement. Callers handle serialization.
 * The rename provides no locking or guarantee of durability after power loss.
 */

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { isUint8Array } from 'node:util/types';
import { ifPresentSync, ignoreMissing } from '../internal/paths';
import type { WriteChunk, WriteData, WriteOptions, WriteResult } from '../types';

/** Strings and byte arrays are iterable but represent a single write. */
function isChunk(value: unknown): value is WriteChunk {
  return typeof value === 'string' || isUint8Array(value);
}

/** Check the iterator methods without starting a one-shot source. */
function isIterable(value: unknown) {
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return false;
  return (Symbol.asyncIterator in value && typeof value[Symbol.asyncIterator] === 'function')
    || (Symbol.iterator in value && typeof value[Symbol.iterator] === 'function');
}

/** Validate each chunk as the file writer requests it, including object-mode streams. */
async function* chunks(source: Iterable<unknown> | AsyncIterable<unknown>, signal?: AbortSignal) {
  for await (const chunk of source) {
    signal?.throwIfAborted();
    if (!isChunk(chunk)) throw new TypeError('Write chunks must be strings or Uint8Arrays');
    yield chunk;
  }
  signal?.throwIfAborted();
}

/** Reject incompatible flags and check cancellation before creating parent directories. */
function settings({ atomic, parents, ifChanged, ...native }: WriteOptions) {
  native.signal?.throwIfAborted();
  if ((atomic || ifChanged) && native.flag !== undefined && native.flag !== 'w') {
    throw new TypeError('Atomic and conditional writes only support flag \'w\'');
  }

  return { atomic, parents, ifChanged, native };
}

/** Choose a sibling path so replacement stays on the destination filesystem. */
function temporaryName(file: string) {
  return path.join(path.dirname(file), '.pwd-fs-' + randomUUID() + '.tmp');
}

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

/** Allow atomic replacement only for a missing or regular file and retain existing rwx bits. */
function existingMode(file: string, stats: fs.Stats | undefined) {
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
  handle: fsp.FileHandle,
  data: WriteData,
  previous: number | undefined,
  { encoding, signal }: WriteOptions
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
  fd: number,
  data: WriteChunk,
  previous: number | undefined,
  encoding?: BufferEncoding
) {
  try {
    fs.writeFileSync(fd, data, { encoding });
    if (previous !== undefined) fs.fchmodSync(fd, previous);
  }
  finally {
    fs.closeSync(fd);
  }
}

/** Reject incompatible sources before opening a file or requesting the first chunk. */
export async function write(
  file: string,
  data: WriteData,
  options: WriteOptions = {}
): Promise<WriteResult> {
  const config = settings(options);
  if (isChunk(data)) return writeFile(file, data, config);
  if (config.ifChanged) throw new TypeError('ifChanged requires a string or Uint8Array');
  if (!isIterable(data)) {
    throw new TypeError('Expected a string, Uint8Array or iterable of write chunks');
  }

  const { signal } = config.native;
  const consume = (source: Iterable<unknown> | AsyncIterable<unknown>) =>
    writeFile(file, chunks(source, signal), config);

  // Listen for stream errors while the destination is opening and destroy on cancellation.
  return data instanceof Readable ? pipeline(data, consume, { signal }) : consume(data);
}

/** Compare encoded content on request and publish atomic writes only after closing the file. */
async function writeFile(
  file: string,
  data: WriteData,
  { atomic, parents, ifChanged, native }: ReturnType<typeof settings>
): Promise<WriteResult> {
  const { mode, signal, encoding } = native;

  if (parents) await fsp.mkdir(path.dirname(file), { recursive: true });

  let previous: number | undefined;
  if (atomic || ifChanged) {
    const stats = await (atomic ? fsp.lstat(file) : fsp.stat(file)).catch(ignoreMissing);
    if (atomic) previous = existingMode(file, stats);

    const bytes = ifChanged && isChunk(data) && comparisonBytes(stats, data, encoding);
    if (bytes) {
      const current = await fsp.readFile(file, { signal }).catch(ignoreMissing);
      if (current?.equals(bytes)) return 'unchanged';
    }
  }

  signal?.throwIfAborted();
  if (!atomic) {
    await fsp.writeFile(file, data, native);
    return 'written';
  }

  const temporary = temporaryName(file);
  const handle = await fsp.open(temporary, 'wx', previous ?? mode);

  try {
    await writeAndClose(handle, data, previous, native);

    signal?.throwIfAborted();
    await fsp.rename(temporary, file);
    return 'written';
  }
  catch (reason) {
    await fsp.rm(temporary, { force: true });
    throw reason;
  }
}

/** Perform the same byte comparison and replacement steps with synchronous filesystem calls. */
export function writeSync(
  file: string,
  data: WriteChunk,
  options: WriteOptions = {}
): WriteResult {
  const { atomic, parents, ifChanged, native } = settings(options);
  const { mode, signal, encoding } = native;

  if (parents) fs.mkdirSync(path.dirname(file), { recursive: true });

  let previous: number | undefined;
  if (atomic || ifChanged) {
    const stat = atomic ? fs.lstatSync : fs.statSync;
    const stats = ifPresentSync(() => stat(file));
    if (atomic) previous = existingMode(file, stats);

    const bytes = ifChanged && comparisonBytes(stats, data, encoding);
    if (bytes) {
      const current = ifPresentSync(() => fs.readFileSync(file));
      if (current?.equals(bytes)) return 'unchanged';
    }
  }

  signal?.throwIfAborted();
  if (!atomic) {
    fs.writeFileSync(file, data, native);
    return 'written';
  }

  const temporary = temporaryName(file);
  const fd = fs.openSync(temporary, 'wx', previous ?? mode);

  try {
    writeAndCloseSync(fd, data, previous, encoding);

    signal?.throwIfAborted();
    fs.renameSync(temporary, file);
    return 'written';
  }
  catch (reason) {
    fs.rmSync(temporary, { force: true });
    throw reason;
  }
}
