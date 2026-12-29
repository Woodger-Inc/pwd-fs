/**
 * Select supported settings before passing them from one operation to another.
 * A shared options object may contain fields outside the TypeScript interface.
 */

import type { AppendOptions, JsonWriteOptions, WriteOptions } from '../types';

/** Reject incompatible flags and check cancellation before creating parent directories. */
export function writeOptions(options: WriteOptions) {
  const { atomic, parents, ifChanged, flag, mode, encoding, signal } = options;
  signal?.throwIfAborted();
  if (flag !== undefined && flag !== 'w') {
    if (ifChanged) throw new TypeError('Conditional writes only support flag \'w\'');
    if (atomic && flag !== 'wx') throw new TypeError('Atomic writes require flag \'w\' or \'wx\'');
  }

  return { atomic, parents, ifChanged, native: { flag, mode, encoding, signal } };
}

export type NativeWriteOptions = ReturnType<typeof writeOptions>['native'];

/** JSON always replaces the destination with UTF-8 text. */
export function jsonWriteOptions(options: JsonWriteOptions): WriteOptions {
  const { atomic = false, parents = false, ifChanged = false, mode = 0o666, signal } = options;
  return { atomic, parents, ifChanged, mode, ...(signal && { signal }) };
}

/** Only accept settings that leave the destination open for append. */
export function appendOptions(options: AppendOptions = {}): WriteOptions {
  const { parents = false, mode = 0o666, encoding = 'utf8', signal } = options;
  return { flag: 'a', parents, mode, encoding, ...(signal && { signal }) };
}
