import fs from 'node:fs';
import fsp from 'node:fs/promises';

export async function symlink(target: string, link: string) {
  const type = process.platform === 'win32'
    ? (await fsp.stat(target)).isDirectory() ? 'junction' : 'file'
    : undefined;
  await fsp.symlink(target, link, type);
}

export function symlinkSync(target: string, link: string) {
  const type = process.platform === 'win32'
    ? fs.statSync(target).isDirectory() ? 'junction' : 'file'
    : undefined;
  fs.symlinkSync(target, link, type);
}
