/** Parse complete UTF-8 records with path and line diagnostics. */

import type { FileSystemAdapter } from '../adapters/adapter';
import { byteLines } from '../internal/byte-lines';
import { syncResult } from '../internal/sync-result';
import type { JsonLineDecoder, JsonLinesReadOptions, SyncJsonLineDecoder } from '../types';
import { readBlocks, readBlocksSync } from './read';

type ReaderArgument = JsonLineDecoder<unknown> | JsonLinesReadOptions;

/** Decode each record strictly. Keep a BOM visible so JSON.parse can reject it. */
export function jsonLineReader(path: string, argument?: ReaderArgument, options?: JsonLinesReadOptions) {
  const decode = typeof argument === 'function' ? argument : undefined;
  const { maxLineBytes, signal } = (typeof argument === 'function' ? options : argument) ?? {};
  const lines = byteLines(path, maxLineBytes, signal, 'JSON line');
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

  /** Keep decoder errors outside the syntax error handler. */
  function* records(block: Buffer) {
    for (const { bytes, lineNumber } of lines(block)) {
      let line: string;
      let value: unknown;
      try {
        line = decoder.decode(bytes);
        value = JSON.parse(line);
      }
      catch (cause) {
        const error = new SyntaxError('Invalid JSON line at ' + path + ':' + lineNumber, { cause });
        throw Object.assign(error, { path, lineNumber });
      }
      yield decode ? decode(value, { path, lineNumber, line }) : value;
    }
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
    const { records, signal } = jsonLineReader(file, argument, options);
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
    const { records, signal } = jsonLineReader(file, argument, options);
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
