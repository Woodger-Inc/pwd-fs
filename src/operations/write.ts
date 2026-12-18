import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { WriteOptions } from '../types';
import { isMissing } from './access';

function temporaryName(file: string, flag: string | undefined) {
  if (flag !== undefined && flag !== 'w') {
    throw new TypeError("Atomic writes only support flag 'w'");
  }
  return path.join(path.dirname(file), '.pwd-fs-' + randomUUID() + '.tmp');
}

function existingMode(file: string, stats: fs.Stats | undefined) {
  if (!stats) return undefined;
  // Renaming a temporary file onto a link would replace the link itself.
  if (!stats.isFile()) {
    throw Object.assign(new Error('Atomic writes require a regular file: ' + file), {
      code: 'ERR_FS_ATOMIC_TARGET', path: file
    });
  }
  return stats.mode & 0o777;
}

export async function write(file: string, data: string | Uint8Array, options: WriteOptions = {}) {
  const { atomic, ...native } = options;
  if (!atomic) return fsp.writeFile(file, data, native);

  const { flag, mode, signal, encoding } = native;
  signal?.throwIfAborted();
  const temporary = temporaryName(file, flag);
  const stats = await fsp.lstat(file).catch((reason: unknown) => {
    if (!isMissing(reason)) throw reason;
    return undefined;
  });
  const previous = existingMode(file, stats);
  const handle = await fsp.open(temporary, 'wx', previous ?? mode);
  try {
    try {
      await handle.writeFile(data, { encoding, signal });
      if (previous !== undefined) await handle.chmod(previous);
    }
    finally {
      await handle.close();
    }
    signal?.throwIfAborted();
    await fsp.rename(temporary, file);
  }
  catch (reason) {
    await fsp.rm(temporary, { force: true });
    throw reason;
  }
}

export function writeSync(file: string, data: string | Uint8Array, options: WriteOptions = {}) {
  const { atomic, ...native } = options;
  const { flag, mode, signal, encoding } = native;
  signal?.throwIfAborted();
  if (!atomic) return fs.writeFileSync(file, data, native);

  const temporary = temporaryName(file, flag);
  const previous = existingMode(file, fs.lstatSync(file, { throwIfNoEntry: false }));
  const fd = fs.openSync(temporary, 'wx', previous ?? mode);
  try {
    try {
      fs.writeFileSync(fd, data, { encoding });
      if (previous !== undefined) fs.fchmodSync(fd, previous);
    }
    finally {
      fs.closeSync(fd);
    }
    signal?.throwIfAborted();
    fs.renameSync(temporary, file);
  }
  catch (reason) {
    fs.rmSync(temporary, { force: true });
    throw reason;
  }
}
