/**
 * Select supported settings before passing them from one operation to another.
 * A shared options object may contain fields outside the TypeScript interface.
 */

import type { FileSystemAdapter } from '../adapters/adapter';
import type { AppendOptions, JsonWriteOptions, WriteOptions } from '../types';

/** Volatile adapters cannot acknowledge persistence. */
export function unsupportedDurability(file: string) {
  return Object.assign(new Error('Durable writes require persistent storage: ' + file), {
    code: 'ENOTSUP', path: file
  });
}

/** Check storage support before creating parents, starting a source or running an updater. */
export function checkDurability(io: FileSystemAdapter, file: string, durable: boolean | undefined) {
  if (durable !== undefined && typeof durable !== 'boolean') {
    throw new TypeError('durable must be a boolean');
  }
  if (durable && !io.durability) throw unsupportedDurability(file);
}

/** Reject incompatible flags and check cancellation before creating parent directories. */
export function writeOptions(io: FileSystemAdapter, file: string, options: WriteOptions) {
  const { atomic = false, durable = false, parents, ifChanged, flag, mode, encoding, signal } = options;
  signal?.throwIfAborted();
  checkDurability(io, file, durable);
  // The durable writer opens its own descriptor. Validate before 'w' can truncate the file.
  if (durable && encoding && !Buffer.isEncoding(encoding)) {
    throw Object.assign(new TypeError('Invalid write encoding'), { code: 'ERR_INVALID_ARG_VALUE' });
  }
  if (flag !== undefined && flag !== 'w') {
    if (ifChanged) throw new TypeError('Conditional writes only support flag \'w\'');
    if (atomic && flag !== 'wx') throw new TypeError('Atomic writes require flag \'w\' or \'wx\'');
  }

  return { atomic, durable, parents, ifChanged, native: { flag, mode, encoding, signal } };
}

export type NativeWriteOptions = ReturnType<typeof writeOptions>['native'];

/** The first directory created by recursive mkdir determines how far to sync up the path. */
export interface OutputOptions {
  native: NativeWriteOptions;
  atomic: boolean;
  durable: boolean;
  firstCreated: string | undefined;
}

/** JSON always replaces the destination with UTF-8 text. */
export function jsonWriteOptions(options: JsonWriteOptions): WriteOptions {
  const { atomic = false, durable = false, parents = false, ifChanged = false, mode = 0o666, signal } =
    options;
  return { atomic, durable, parents, ifChanged, mode, ...(signal && { signal }) };
}

/** Only accept settings that leave the destination open for append. */
export function appendOptions(options: AppendOptions = {}): WriteOptions {
  const { parents = false, mode = 0o666, encoding = 'utf8', durable = false, signal } = options;
  return { flag: 'a', parents, mode, encoding, durable, ...(signal && { signal }) };
}
