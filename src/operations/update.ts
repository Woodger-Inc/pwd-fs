/**
 * Read an existing file, transform its contents and pass the replacement to the
 * regular writer. Text and JSON updates share the same queue and write policies.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { syncResult } from '../internal/sync-result';
import { withUpdate, withUpdateSync } from '../internal/update-queue';
import type {
  Decoder,
  JsonUpdateOptions,
  SyncDecoder,
  SyncUpdater,
  UpdateOptions,
  Updater
} from '../types';
import { serialize } from './json';
import { write, writeSync } from './write';

/** Keep the input read-only and never append a transformed copy to the original. */
function settings(options: UpdateOptions) {
  if ('flag' in options && options.flag !== undefined && options.flag !== 'w') {
    throw new TypeError('Updates only support replacement writes');
  }

  const { encoding = 'utf8', atomic = false, ifChanged = false, signal } = options;
  return { encoding, atomic, ifChanged, ...(signal && { signal }) };
}

/** Validate the replacement before opening the file for writing. */
function replacement(value: unknown) {
  if (typeof value !== 'string') throw new TypeError('A text updater must return a string');
  return value;
}

/** Hold the turn until the writer has finished, including any temporary file cleanup. */
export function update(file: string, transform: Updater<string>, options: UpdateOptions = {}) {
  const native = settings(options);
  const { encoding, signal } = native;
  return withUpdate(file, signal, async () => {
    const text = await fsp.readFile(file, { encoding, signal });
    signal?.throwIfAborted();
    const next = await transform(text);
    return write(file, replacement(next), native);
  });
}

/** Reject asynchronous callbacks before they can supply a blocking write. */
export function updateSync(file: string, transform: SyncUpdater<string>, options: UpdateOptions = {}) {
  const native = settings(options);
  native.signal?.throwIfAborted();
  return withUpdateSync(file, () => {
    const text = fs.readFileSync(file, native.encoding);
    const next = syncResult(transform(text), 'text updater');
    return writeSync(file, replacement(next), native);
  });
}

/** Await both callbacks and serialize only the transformed value. */
export function updateJson<T>(
  file: string,
  decode: Decoder<T>,
  transform: Updater<Awaited<T>>,
  { spaces, ...options }: JsonUpdateOptions = {}
) {
  return update(file, async text => {
    const current = await decode(JSON.parse(text));
    options.signal?.throwIfAborted();
    const next = await transform(current);
    options.signal?.throwIfAborted();
    return serialize(next, spaces);
  }, { ...options, encoding: 'utf8' });
}

/** Keep promises out of both stages of a synchronous JSON update. */
export function updateJsonSync<T>(
  file: string,
  decode: SyncDecoder<T>,
  transform: SyncUpdater<T>,
  { spaces, ...options }: JsonUpdateOptions = {}
) {
  return updateSync(file, text => {
    const current = syncResult(decode(JSON.parse(text)), 'JSON decoder');
    options.signal?.throwIfAborted();
    const next = syncResult(transform(current), 'JSON updater');
    options.signal?.throwIfAborted();
    return serialize(next, spaces);
  }, { ...options, encoding: 'utf8' });
}
