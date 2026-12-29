import type { FileSystemAdapter } from '../adapters/adapter';
import { isMissing } from '../internal/paths';
import type { TouchOptions } from '../types';
import { write, writeSync } from './write';

/** Create on ENOENT only. Append mode protects a file created between the two calls. */
export async function touch(io: FileSystemAdapter, file: string, options: TouchOptions = {}) {
  const now = new Date();
  try {
    await io.promises.utimes(file, now, now);
  }
  catch (error) {
    if (!isMissing(error)) throw error;
    const { parents = false, mode = 0o666 } = options;
    await write(io, file, '', { flag: 'a', parents, mode });
  }
}

/** Set timestamps without opening existing files for writing. */
export function touchSync(io: FileSystemAdapter, file: string, options: TouchOptions = {}) {
  const now = new Date();
  try {
    io.fs.utimesSync(file, now, now);
  }
  catch (error) {
    if (!isMissing(error)) throw error;
    const { parents = false, mode = 0o666 } = options;
    writeSync(io, file, '', { flag: 'a', parents, mode });
  }
}
