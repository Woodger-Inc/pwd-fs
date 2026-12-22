/**
 * All disk contexts share one adapter, including their update queues.
 * Keep the native modules intact so Node owns descriptor and stream lifetimes.
 */

import fs from 'node:fs';
import promises from 'node:fs/promises';
import type { FileSystemAdapter } from './adapter';

export const nodeAdapter: FileSystemAdapter = {
  fs,
  promises,
  openNative: (file, flags, mode) => promises.open(file, flags, mode)
};
