/**
 * Validate the input before opening the destination. Check individual chunks
 * on demand so the writer can consume a one-shot source with backpressure.
 */

import { isUint8Array } from 'node:util/types';
import type { WriteChunk, WriteData } from '../types';

/** Strings and byte arrays are iterable but represent a single write. */
export function isChunk(value: unknown): value is WriteChunk {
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

/** Keep single chunks intact and defer iteration until the writer requests data. */
export function writeSource(data: WriteData, ifChanged = false, signal?: AbortSignal) {
  if (isChunk(data)) return data;
  if (ifChanged) throw new TypeError('ifChanged requires a string or Uint8Array');
  if (!isIterable(data)) {
    throw new TypeError('Expected a string, Uint8Array or iterable of write chunks');
  }

  return chunks(data, signal);
}
