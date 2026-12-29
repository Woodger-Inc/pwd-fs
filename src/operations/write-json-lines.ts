/** Encode records on demand and delegate publication, cancellation and cleanup to the writer. */

import { Readable } from 'node:stream';
import type { FileSystemAdapter } from '../adapters/adapter';
import { jsonWriteOptions } from '../internal/write-options';
import { isIterable } from '../internal/write-source';
import type { JsonLinesWriteOptions, WriteOptions } from '../types';
import { readRange, readRangeSync } from './content';
import { serialize } from './json';
import { write, writeFileSync, writeReadable } from './write';

type Records = Iterable<unknown> | AsyncIterable<unknown>;

/** JSON Lines always uses UTF-8. An append cannot opt into replacement or comparison. */
function settings(options: JsonLinesWriteOptions, append: boolean): WriteOptions {
  if (append) {
    const { parents = false, mode = 0o666, durable = false, signal } = options;
    return { flag: 'a', parents, mode, durable, ...(signal && { signal }) };
  }
  const { flag = 'w' } = options;
  if (flag !== 'w' && flag !== 'wx') throw new TypeError('JSON Lines writes require \'w\' or \'wx\'');
  return { ...jsonWriteOptions(options), flag };
}

/** Count input records independently of how many lines already exist in an append target. */
function encode(value: unknown, path: string, lineNumber: number) {
  try {
    return serialize(value) + '\n';
  }
  catch (cause) {
    const error = new TypeError('Cannot encode JSON record at ' + path + ':' + lineNumber, { cause });
    throw Object.assign(error, { path, lineNumber });
  }
}

/** The append writer has opened or created the destination before requesting its first record. */
async function* lines(
  io: FileSystemAdapter,
  file: string,
  records: Records,
  { flag, signal }: WriteOptions
) {
  let count = 0;
  for await (const record of records) {
    signal?.throwIfAborted();
    const line = encode(record, file, ++count);
    if (flag === 'a' && count === 1) {
      const { size } = await io.promises.stat(file);
      if (size && (await readRange(io, file, { offset: size - 1, length: 1 }))[0] !== 10) {
        yield '\n' + line;
        continue;
      }
    }
    yield line;
  }
}

/** Read at most one existing byte and never add a separator for an empty sequence. */
function* linesSync(
  io: FileSystemAdapter,
  file: string,
  records: Iterable<unknown>,
  { flag, signal }: WriteOptions
) {
  let count = 0;
  for (const record of records) {
    signal?.throwIfAborted();
    const line = encode(record, file, ++count);
    if (flag === 'a' && count === 1) {
      const { size } = io.fs.statSync(file);
      if (size && readRangeSync(io, file, { offset: size - 1, length: 1 })[0] !== 10) {
        yield '\n' + line;
        continue;
      }
    }
    yield line;
  }
}

/** Reject unsupported sources before opening or truncating the destination. */
export async function writeJsonLines(
  io: FileSystemAdapter,
  file: string,
  records: Records,
  options: JsonLinesWriteOptions = {},
  append = false
) {
  async function consume(source: Records) {
    if (!isIterable(source)) throw new TypeError('Expected a sequence of JSON records');
    const output = settings(options, append);
    return write(io, file, lines(io, file, source, output), output);
  }

  return records instanceof Readable
    ? writeReadable(records, consume, options.signal)
    : consume(records);
}

/** Iterate the input once through the blocking descriptor owned by the writer. */
export function writeJsonLinesSync(
  io: FileSystemAdapter,
  file: string,
  records: Iterable<unknown>,
  options: JsonLinesWriteOptions = {},
  append = false
) {
  if (typeof records === 'string' || !records || typeof records[Symbol.iterator] !== 'function') {
    throw new TypeError('Expected a synchronous iterable of JSON values');
  }
  const output = settings(options, append);
  return writeFileSync(io, file, linesSync(io, file, records, output), output);
}
