import type { Decoder, SyncDecoder } from '../types';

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
  function readJson(file: string): Promise<unknown>;
  function readJson<T>(file: string, decode: Decoder<T>): Promise<Awaited<T> | Extract<R, undefined>>;
  async function readJson(file: string, decode?: Decoder<unknown>) {
    const text = await read(file);
    if (text === undefined) return undefined;
    const value: unknown = JSON.parse(text);
    return decode ? decode(value) : value;
  }
  return readJson;
}

export function jsonReaderSync<R extends string | undefined>(read: (file: string) => R) {
  function readJson(file: string): unknown;
  function readJson<T>(file: string, decode: SyncDecoder<T>): T | Extract<R, undefined>;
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
