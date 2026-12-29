/** Share one cancellable, lazy iterator between text and typed JSON Lines tails. */

import { addAbortListener } from 'node:events';
import type { FileSystemAdapter } from '../adapters/adapter';
import { byteLines } from '../internal/byte-lines';
import { tailBlocks } from '../internal/tail-blocks';
import type { JsonLineDecoder, TailOptions } from '../types';
import { jsonLineReader } from './read-json-lines';

type Parser<T> = (block: Buffer) => Iterable<T>;

/** A new parser per file prevents an incomplete record from spanning two files. */
async function* records<T>(
  io: FileSystemAdapter,
  file: string,
  options: TailOptions,
  signal: AbortSignal,
  parser: (signal: AbortSignal) => Parser<T>
) {
  let parse = parser(signal);
  for await (const block of tailBlocks(io, file, options, signal)) {
    if (block === null) {
      parse = parser(signal);
      continue;
    }
    for (const record of parse(block)) {
      const result = await record;
      signal.throwIfAborted();
      yield result;
    }
  }
}

/** A generator's return() queues behind a pending next(). Wake its wait before closing it. */
function subscribe<T>(
  io: FileSystemAdapter,
  file: string,
  options: TailOptions,
  parser: (signal: AbortSignal) => Parser<T>
): AsyncIterableIterator<T> {
  const stop = new AbortController();
  const { signal } = options;
  const combined = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
  const source = records(io, file, options, combined, parser);
  const done = { done: true, value: undefined } as const;
  let listener: Disposable | undefined;
  let closed = false;

  function finish() {
    closed = true;
    listener?.[Symbol.dispose]();
  }

  return {
    [Symbol.asyncIterator]() { return this; },
    async next() {
      if (closed) return done;
      try {
        combined.throwIfAborted();
        if (signal && !listener) {
          // Also release the handle if the signal fires while paused at a yield.
          listener = addAbortListener(signal, () => {
            void source.return().catch(() => undefined);
          });
        }
        const result = await source.next();
        combined.throwIfAborted();
        if (result.done) finish();
        return result;
      }
      catch (error) {
        finish();
        if (stop.signal.aborted && error === stop.signal.reason) return done;
        throw error;
      }
    },
    async return() {
      finish();
      stop.abort();
      await source.return();
      return done;
    }
  };
}

/** Decode UTF-8 only once a whole line is available, including across separate appends. */
export function tail(io: FileSystemAdapter, file: string, options: TailOptions = {}) {
  return subscribe(io, file, options, signal => {
    const lines = byteLines(file, options.maxLineBytes, signal);
    return function* parse(block) {
      for (const { bytes } of lines(block)) yield bytes.toString('utf8');
    };
  });
}

/** Use the same strict JSON parser and optional decoder as readJsonLines. */
export function jsonTailReader(io: FileSystemAdapter, resolve: (file: string) => string) {
  function tailJsonLines(path: string, options?: TailOptions): AsyncIterableIterator<unknown>;
  function tailJsonLines<T>(
    path: string,
    decode: JsonLineDecoder<T>,
    options?: TailOptions
  ): AsyncIterableIterator<Awaited<T>>;
  function tailJsonLines(
    path: string,
    argument?: JsonLineDecoder<unknown> | TailOptions,
    options: TailOptions = {}
  ) {
    const file = resolve(path);
    const settings = typeof argument === 'function' ? options : argument ?? {};
    return subscribe(io, file, settings, signal => {
      const input = { ...settings, signal };
      return jsonLineReader(file, typeof argument === 'function' ? argument : input, input).records;
    });
  }

  return tailJsonLines;
}
