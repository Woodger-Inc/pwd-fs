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
function settings(options: UpdateOptions, encoding: BufferEncoding = options.encoding ?? 'utf8') {
  if ('flag' in options && options.flag !== undefined && options.flag !== 'w') {
    throw new TypeError('Updates only support replacement writes');
  }

  const { atomic = false, ifChanged = false, signal } = options;
  return { encoding, atomic, ifChanged, ...(signal && { signal }) };
}

/** Validate the replacement before opening the file for writing. */
function replacement(value: unknown) {
  if (typeof value !== 'string') throw new TypeError('A text updater must return a string');
  return value;
}

/** Hold the turn until the writer has finished, including any temporary file cleanup. */
function updateText(file: string, transform: Updater<string>, native: ReturnType<typeof settings>) {
  const { encoding, signal } = native;
  return withUpdate(file, signal, async () => {
    const text = await fsp.readFile(file, { encoding, signal });
    signal?.throwIfAborted();
    const next = await transform(text);
    return write(file, replacement(next), native);
  });
}

/** Reject asynchronous callbacks before they can supply a blocking write. */
function updateTextSync(
  file: string,
  transform: SyncUpdater<string>,
  native: ReturnType<typeof settings>
) {
  native.signal?.throwIfAborted();
  return withUpdateSync(file, () => {
    const text = fs.readFileSync(file, native.encoding);
    const next = syncResult(transform(text), 'text updater');
    return writeSync(file, replacement(next), native);
  });
}

/** Use the requested text encoding in both directions. */
export function update(file: string, transform: Updater<string>, options: UpdateOptions = {}) {
  return updateText(file, transform, settings(options));
}

/** Use the same replacement settings for a blocking update. */
export function updateSync(file: string, transform: SyncUpdater<string>, options: UpdateOptions = {}) {
  return updateTextSync(file, transform, settings(options));
}

/** Await both callbacks and serialize only the transformed value. */
export function updateJson<T>(
  file: string,
  decode: Decoder<T>,
  transform: Updater<Awaited<T>>,
  options: JsonUpdateOptions = {}
) {
  const { spaces } = options;
  const native = settings(options, 'utf8');
  return updateText(file, async text => {
    const current = await decode(JSON.parse(text));
    native.signal?.throwIfAborted();
    const next = await transform(current);
    native.signal?.throwIfAborted();
    return serialize(next, spaces);
  }, native);
}

/** Keep promises out of both stages of a synchronous JSON update. */
export function updateJsonSync<T>(
  file: string,
  decode: SyncDecoder<T>,
  transform: SyncUpdater<T>,
  options: JsonUpdateOptions = {}
) {
  const { spaces } = options;
  const native = settings(options, 'utf8');
  return updateTextSync(file, text => {
    const current = syncResult(decode(JSON.parse(text)), 'JSON decoder');
    native.signal?.throwIfAborted();
    const next = syncResult(transform(current), 'JSON updater');
    native.signal?.throwIfAborted();
    return serialize(next, spaces);
  }, native);
}
