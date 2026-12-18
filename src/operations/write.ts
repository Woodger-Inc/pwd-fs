import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { ignoreMissing } from '../internal/paths';
import type { WriteOptions, WriteResult } from '../types';

function settings({ atomic, parents, ifChanged, ...native }: WriteOptions) {
  native.signal?.throwIfAborted();
  if ((atomic || ifChanged) && native.flag !== undefined && native.flag !== 'w') {
    throw new TypeError("Atomic and conditional writes only support flag 'w'");
  }
  return { atomic, parents, ifChanged, native };
}

function temporaryName(file: string) {
  return path.join(path.dirname(file), '.pwd-fs-' + randomUUID() + '.tmp');
}

function comparisonBytes(stats: fs.Stats | undefined, data: string | Uint8Array, encoding?: BufferEncoding) {
  if (!stats?.isFile()) return undefined;
  const bytes = typeof data === 'string' ? Buffer.from(data, encoding) : data;
  return stats.size === bytes.byteLength ? bytes : undefined;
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

export async function write(file: string, data: string | Uint8Array, options: WriteOptions = {}): Promise<WriteResult> {
  const { atomic, parents, ifChanged, native } = settings(options);
  const { mode, signal, encoding } = native;
  if (parents) await fsp.mkdir(path.dirname(file), { recursive: true });

  let previous: number | undefined;
  if (atomic || ifChanged) {
    const stats = await (atomic ? fsp.lstat(file) : fsp.stat(file)).catch(ignoreMissing);
    if (atomic) previous = existingMode(file, stats);
    const bytes = ifChanged && comparisonBytes(stats, data, encoding);
    if (bytes && (await fsp.readFile(file, { signal }).catch(ignoreMissing))?.equals(bytes)) {
      return 'unchanged';
    }
  }
  signal?.throwIfAborted();
  if (!atomic) {
    await fsp.writeFile(file, data, native);
    return 'written';
  }

  const temporary = temporaryName(file);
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
    return 'written';
  }
  catch (reason) {
    await fsp.rm(temporary, { force: true });
    throw reason;
  }
}

export function writeSync(file: string, data: string | Uint8Array, options: WriteOptions = {}): WriteResult {
  const { atomic, parents, ifChanged, native } = settings(options);
  const { mode, signal, encoding } = native;
  if (parents) fs.mkdirSync(path.dirname(file), { recursive: true });

  let previous: number | undefined;
  if (atomic || ifChanged) {
    const stat = atomic ? fs.lstatSync : fs.statSync;
    const stats = stat(file, { throwIfNoEntry: false });
    if (atomic) previous = existingMode(file, stats);
    const bytes = ifChanged && comparisonBytes(stats, data, encoding);
    if (bytes) {
      try {
        if (fs.readFileSync(file).equals(bytes)) return 'unchanged';
      }
      catch (reason) {
        ignoreMissing(reason);
      }
    }
  }
  signal?.throwIfAborted();
  if (!atomic) {
    fs.writeFileSync(file, data, native);
    return 'written';
  }

  const temporary = temporaryName(file);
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
    return 'written';
  }
  catch (reason) {
    fs.rmSync(temporary, { force: true });
    throw reason;
  }
}
