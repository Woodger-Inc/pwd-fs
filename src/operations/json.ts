/**
 * Converts between JSON text and JavaScript values, including optional decoding.
 * The context supplies text readers and forwards serialized text to the writer.
 * Filesystem error handling stays outside parsing and user decoders.
 */

import type { Decoder, SyncDecoder } from '../types';

/** Validate indentation and serialization before the caller creates a destination. */
export function serialize(value: unknown, spaces?: number) {
  if (spaces !== undefined && (!Number.isInteger(spaces) || spaces < 0 || spaces > 10)) {
    throw new RangeError('spaces must be an integer between 0 and 10');
  }

  const text = JSON.stringify(value, null, spaces);
  if (text === undefined) throw new TypeError('Expected a JSON-serializable value');

  return text;
}

// Only optional text readers can supply undefined. Decode outside the
// filesystem error handler so even a decoder's ENOENT reaches the caller.
export function jsonReader<R extends string | undefined>(read: (file: string) => Promise<R>) {
  /** Read a JSON value without assuming its shape. */
  function readJson(file: string): Promise<unknown>;
  /** Infer the result from the caller’s decoder, preserving optional reads. */
  function readJson<T>(
    file: string,
    decode: Decoder<T>
  ): Promise<Awaited<T> | Extract<R, undefined>>;
  /** Skip decoding only when the optional reader reports a missing file. */
  async function readJson(file: string, decode?: Decoder<unknown>) {
    const text = await read(file);
    if (text === undefined) return undefined;

    const value: unknown = JSON.parse(text);
    return decode ? decode(value) : value;
  }

  return readJson;
}

/** Bind a blocking text reader and keep missing files distinct from JSON null. */
export function jsonReaderSync<R extends string | undefined>(read: (file: string) => R) {
  /** Return an unvalidated JSON value to the synchronous caller. */
  function readJson(file: string): unknown;
  /** Keep decoder results synchronous and preserve a missing entry. */
  function readJson<T>(file: string, decode: SyncDecoder<T>): T | Extract<R, undefined>;
  /** Propagate parse errors and reject thenables from synchronous decoders. */
  function readJson(file: string, decode?: Decoder<unknown>) {
    const text = read(file);
    if (text === undefined) return undefined;

    const value: unknown = JSON.parse(text);
    const result = decode ? decode(value) : value;

    if (result !== null && (typeof result === 'object' || typeof result === 'function')
      && 'then' in result && typeof result.then === 'function') {
      // A rejected decoder promise must not also cause an unhandled rejection.
      if (result instanceof Promise) void result.catch(() => undefined);
      throw new TypeError('A synchronous JSON decoder cannot return a promise');
    }

    return result;
  }

  return readJson;
}
