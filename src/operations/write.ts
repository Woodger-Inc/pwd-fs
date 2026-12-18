/**
 * Writes encoded text or bytes to a resolved path and owns conditional writes,
 * temporary file cleanup and atomic replacement. Callers handle serialization.
 * The rename provides no locking or guarantee of durability after power loss.
 */

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { ifPresentSync, ignoreMissing } from '../internal/paths';
import type { WriteOptions, WriteResult } from '../types';

/** Reject incompatible flags and check cancellation before creating parent directories. */
function settings({ atomic, parents, ifChanged, ...native }: WriteOptions) {
  native.signal?.throwIfAborted();
  if ((atomic || ifChanged) && native.flag !== undefined && native.flag !== 'w') {
    throw new TypeError('Atomic and conditional writes only support flag \'w\'');
  }

  return { atomic, parents, ifChanged, native };
}

/** Choose a sibling path so replacement stays on the destination filesystem. */
function temporaryName(file: string) {
  return path.join(path.dirname(file), '.pwd-fs-' + randomUUID() + '.tmp');
}

/** Avoid reading the target when its type or byte length rules out equality. */
function comparisonBytes(
  stats: fs.Stats | undefined,
  data: string | Uint8Array,
  encoding?: BufferEncoding
) {
  if (!stats?.isFile()) return undefined;

  const bytes = typeof data === 'string' ? Buffer.from(data, encoding) : data;
  return stats.size === bytes.byteLength ? bytes : undefined;
}

/** Allow atomic replacement only for a missing or regular file and retain existing rwx bits. */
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

/** Finish the temporary file and close its handle before the caller renames or removes it. */
async function writeAndClose(
  handle: fsp.FileHandle,
  data: string | Uint8Array,
  previous: number | undefined,
  { encoding, signal }: WriteOptions
) {
  try {
    await handle.writeFile(data, { encoding, signal });
    if (previous !== undefined) await handle.chmod(previous);
  }
  finally {
    await handle.close();
  }
}

/** Restore the target mode on the temporary file and close the descriptor even on failure. */
function writeAndCloseSync(
  fd: number,
  data: string | Uint8Array,
  previous: number | undefined,
  encoding?: BufferEncoding
) {
  try {
    fs.writeFileSync(fd, data, { encoding });
    if (previous !== undefined) fs.fchmodSync(fd, previous);
  }
  finally {
    fs.closeSync(fd);
  }
}

/** Compare encoded content on request and publish atomic writes only after closing the file. */
export async function write(
  file: string,
  data: string | Uint8Array,
  options: WriteOptions = {}
): Promise<WriteResult> {
  const { atomic, parents, ifChanged, native } = settings(options);
  const { mode, signal, encoding } = native;

  if (parents) await fsp.mkdir(path.dirname(file), { recursive: true });

  let previous: number | undefined;
  if (atomic || ifChanged) {
    const stats = await (atomic ? fsp.lstat(file) : fsp.stat(file)).catch(ignoreMissing);
    if (atomic) previous = existingMode(file, stats);

    const bytes = ifChanged && comparisonBytes(stats, data, encoding);
    if (bytes) {
      const current = await fsp.readFile(file, { signal }).catch(ignoreMissing);
      if (current?.equals(bytes)) return 'unchanged';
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
    await writeAndClose(handle, data, previous, native);

    signal?.throwIfAborted();
    await fsp.rename(temporary, file);
    return 'written';
  }
  catch (reason) {
    await fsp.rm(temporary, { force: true });
    throw reason;
  }
}

/** Perform the same byte comparison and replacement steps with synchronous filesystem calls. */
export function writeSync(
  file: string,
  data: string | Uint8Array,
  options: WriteOptions = {}
): WriteResult {
  const { atomic, parents, ifChanged, native } = settings(options);
  const { mode, signal, encoding } = native;

  if (parents) fs.mkdirSync(path.dirname(file), { recursive: true });

  let previous: number | undefined;
  if (atomic || ifChanged) {
    const stat = atomic ? fs.lstatSync : fs.statSync;
    const stats = ifPresentSync(() => stat(file));
    if (atomic) previous = existingMode(file, stats);

    const bytes = ifChanged && comparisonBytes(stats, data, encoding);
    if (bytes) {
      const current = ifPresentSync(() => fs.readFileSync(file));
      if (current?.equals(bytes)) return 'unchanged';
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
    writeAndCloseSync(fd, data, previous, encoding);

    signal?.throwIfAborted();
    fs.renameSync(temporary, file);
    return 'written';
  }
  catch (reason) {
    fs.rmSync(temporary, { force: true });
    throw reason;
  }
}
