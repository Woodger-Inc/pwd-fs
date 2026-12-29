/** Split UTF-8 records on bytes so the size limit also applies to unfinished lines. */

import type { FileSystemAdapter } from '../adapters/adapter';
import { syncResult } from '../internal/sync-result';
import type { JsonLineDecoder, JsonLinesReadOptions, SyncJsonLineDecoder } from '../types';
import { readBlocks, readBlocksSync } from './read';

type ReaderArgument = JsonLineDecoder<unknown> | JsonLinesReadOptions;

/** Decode each record strictly. Keep a BOM visible so JSON.parse can reject it. */
function reader(path: string, argument?: ReaderArgument, options?: JsonLinesReadOptions) {
  const decode = typeof argument === 'function' ? argument : undefined;
  const { maxLineBytes, signal } = (typeof argument === 'function' ? options : argument) ?? {};
  signal?.throwIfAborted();
  if (maxLineBytes !== undefined && (!Number.isSafeInteger(maxLineBytes) || maxLineBytes <= 0)) {
    throw new RangeError('maxLineBytes must be a positive safe integer');
  }

  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const parts: Buffer[] = [];
  let size = 0;
  let lineNumber = 1;

  /** A CR at the end of a block might introduce a CRLF across the boundary. */
  function checkSize(length: number) {
    if (maxLineBytes !== undefined && length > maxLineBytes) {
      const error = new RangeError('JSON line exceeds maxLineBytes at ' + path + ':' + lineNumber);
      throw Object.assign(error, { path, lineNumber });
    }
  }

  /** Keep decoder errors outside the syntax error handler. */
  function parse(tail: Buffer, terminated: boolean) {
    const length = size + tail.length;
    const last = tail.length ? tail.at(-1) : parts.at(-1)?.at(-1);
    const bytes = terminated && last === 13 ? length - 1 : length;
    checkSize(bytes);
    const data = size ? Buffer.concat([...parts, tail], length) : tail;
    parts.length = 0;
    size = 0;
    let line: string;
    let value: unknown;
    try {
      line = decoder.decode(data.subarray(0, bytes));
      value = JSON.parse(line);
    }
    catch (cause) {
      const error = new SyntaxError('Invalid JSON line at ' + path + ':' + lineNumber, { cause });
      throw Object.assign(error, { path, lineNumber });
    }
    const info = { path, lineNumber, line };
    lineNumber++;
    return decode ? decode(value, info) : value;
  }

  /** Copy only fragments that must outlive the current reusable block. */
  function* records(block: Buffer) {
    let start = 0;
    for (;;) {
      signal?.throwIfAborted();
      const end = block.indexOf(10, start);
      if (end === -1) break;
      yield parse(block.subarray(start, end), true);
      start = end + 1;
    }
    if (start < block.length) {
      const tail = block.subarray(start);
      size += tail.length;
      checkSize(tail.at(-1) === 13 ? size - 1 : size);
      parts.push(Buffer.from(tail));
    }
    if (block.length === 0 && size) yield parse(block, false);
  }

  return { records, signal };
}

/** Bind the path resolver and keep opening the file lazy until the first next(). */
export function jsonLinesReader(io: FileSystemAdapter, resolve: (path: string) => string) {
  function readJsonLines(path: string, options?: JsonLinesReadOptions): AsyncIterableIterator<unknown>;
  function readJsonLines<T>(
    path: string,
    decode: JsonLineDecoder<T>,
    options?: JsonLinesReadOptions
  ): AsyncIterableIterator<Awaited<T>>;
  async function* readJsonLines(path: string, argument?: ReaderArgument, options?: JsonLinesReadOptions) {
    const file = resolve(path);
    const { records, signal } = reader(file, argument, options);
    for await (const block of readBlocks(io, file, 'r', signal)) {
      for (const record of records(block)) {
        const result = await record;
        signal?.throwIfAborted();
        yield result;
      }
    }
  }

  return readJsonLines;
}

/** Reject promises from blocking decoders before exposing a record. */
export function jsonLinesReaderSync(io: FileSystemAdapter, resolve: (path: string) => string) {
  function readJsonLines(path: string, options?: JsonLinesReadOptions): IterableIterator<unknown>;
  function readJsonLines<T>(
    path: string,
    decode: SyncJsonLineDecoder<T>,
    options?: JsonLinesReadOptions
  ): IterableIterator<T>;
  function* readJsonLines(path: string, argument?: ReaderArgument, options?: JsonLinesReadOptions) {
    const file = resolve(path);
    const { records, signal } = reader(file, argument, options);
    for (const block of readBlocksSync(io, file, 'r', signal)) {
      for (const record of records(block)) {
        const result = syncResult(record, 'JSON Lines decoder');
        signal?.throwIfAborted();
        yield result;
      }
    }
  }

  return readJsonLines;
}
