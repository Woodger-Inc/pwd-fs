/**
 * Creates links from paths already resolved by the context. Windows needs a
 * link type derived from the target. Copying stored link text has separate rules
 * in the copy operation.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';

/** Inspect the Windows target before choosing between a junction and a file link. */
export async function symlink(target: string, link: string) {
  const type = process.platform === 'win32'
    ? (await fsp.stat(target)).isDirectory() ? 'junction' : 'file'
    : undefined;

  await fsp.symlink(target, link, type);
}

/** Leave target resolution to the OS on POSIX, allowing a link to a missing entry. */
export function symlinkSync(target: string, link: string) {
  const type = process.platform === 'win32'
    ? fs.statSync(target).isDirectory() ? 'junction' : 'file'
    : undefined;

  fs.symlinkSync(target, link, type);
}
