/**
 * Validate the input before opening the destination. Check individual chunks
 * on demand so the writer can consume a one-shot source with backpressure.
 */

import { addAbortSignal, Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { isUint8Array } from 'node:util/types';
import type { WriteChunk, WriteData, WriteResult } from '../types';

/** Own a Readable before resolving the destination, including for JSON Lines encoders. */
export function withWriteSource(
  source: unknown,
  signal: AbortSignal | undefined,
  write: () => Promise<WriteResult>
) {
  if (!(source instanceof Readable)) return write();
  // Cancel blocked reads, but leave publication alone once the source has ended.
  // An already cancelled writer reports the original signal reason from writeOptions.
  if (signal && !signal.aborted) addAbortSignal(signal, source);
  // The writer pulls from this stream directly. Reject synchronous path errors inside the pipeline.
  return pipeline(source, async () => write());
}

/** Strings and byte arrays are iterable but represent a single write. */
export function isChunk(value: unknown): value is WriteChunk {
  return typeof value === 'string' || isUint8Array(value);
}

/** Check the iterator methods without starting a one-shot source. */
export function isIterable(value: unknown) {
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

/** Keep single chunks intact and defer iteration until the writer requests data. */
export function writeSource(data: WriteData, signal?: AbortSignal) {
  if (isChunk(data)) return data;
  if (!isIterable(data)) {
    throw new TypeError('Expected a string, Uint8Array or iterable of write chunks');
  }

  return chunks(data, signal);
}
