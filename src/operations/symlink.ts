/**
 * Creates links from paths already resolved by the context. Windows needs a
 * link type derived from the target. Copying stored link text has separate rules
 * in the copy operation.
 */

import type { FileSystemAdapter } from '../adapters/adapter';

/** Inspect the Windows target before choosing between a junction and a file link. */
export async function symlink(io: FileSystemAdapter, target: string, link: string) {
  const type = process.platform === 'win32'
    ? (await io.promises.stat(target)).isDirectory() ? 'junction' : 'file'
    : undefined;

  await io.promises.symlink(target, link, type);
}

/** Leave target resolution to the OS on POSIX, allowing a link to a missing entry. */
export function symlinkSync(io: FileSystemAdapter, target: string, link: string) {
  const type = process.platform === 'win32'
    ? io.fs.statSync(target).isDirectory() ? 'junction' : 'file'
    : undefined;

  io.fs.symlinkSync(target, link, type);
}
