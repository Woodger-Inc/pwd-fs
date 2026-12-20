/**
 * Select supported settings before passing them from one operation to another.
 * A shared options object may contain fields outside the TypeScript interface.
 */

import type { JsonWriteOptions, WriteOptions } from '../types';

/** Reject incompatible flags and check cancellation before creating parent directories. */
export function writeOptions(options: WriteOptions) {
  const { atomic, parents, ifChanged, flag, mode, encoding, signal } = options;
  signal?.throwIfAborted();
  if ((atomic || ifChanged) && flag !== undefined && flag !== 'w') {
    throw new TypeError('Atomic and conditional writes only support flag \'w\'');
  }

  return { atomic, parents, ifChanged, native: { flag, mode, encoding, signal } };
}

export type NativeWriteOptions = ReturnType<typeof writeOptions>['native'];

/** JSON always replaces the destination with UTF-8 text. */
export function jsonWriteOptions(options: JsonWriteOptions): WriteOptions {
  const { atomic = false, parents = false, ifChanged = false, mode = 0o666, signal } = options;
  return { atomic, parents, ifChanged, mode, ...(signal && { signal }) };
}
