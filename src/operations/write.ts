/**
 * Compare encoded content when requested, then choose direct or atomic output.
 * Callers handle serialization and pass the resolved destination path.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { atomicTargetMode, atomicWrite, atomicWriteSync } from '../internal/atomic-write';
import { ifPresentSync, ignoreMissing } from '../internal/paths';
import { writeOptions } from '../internal/write-options';
import { isChunk, writeSource } from '../internal/write-source';
import type { WriteChunk, WriteData, WriteOptions, WriteResult } from '../types';
import { equals } from './content';

/** Avoid reading the target when its type or byte length rules out equality. */
function comparisonBytes(
  stats: fs.Stats | undefined,
  data: WriteChunk,
  encoding?: BufferEncoding
) {
  if (!stats?.isFile()) return undefined;

  const bytes = typeof data === 'string' ? Buffer.from(data, encoding) : data;
  return stats.size === bytes.byteLength ? bytes : undefined;
}

/** A producer may replace the destination while streaming. Check its type again before reading. */
async function matchesTarget(file: string, temporary: string, signal?: AbortSignal) {
  const stats = await fsp.lstat(file).catch(ignoreMissing);
  if (!stats) return false;

  atomicTargetMode(file, stats);
  return equals(file, temporary, signal ? { signal } : {});
}

/** Attach error handling to a Readable before validation can reject the write. */
export async function write(
  file: string,
  data: WriteData,
  options: WriteOptions = {}
): Promise<WriteResult> {
  if (!(data instanceof Readable)) return writeFile(file, data, options);

  // Let writeOptions throw the original reason for a pre-aborted signal. Passing it
  // to pipeline as well can replace that reason with an AbortError on Node 24.8.
  const { signal } = options;
  return pipeline(data, source => writeFile(file, source, options), {
    signal: signal?.aborted ? undefined : signal
  });
}

/** Compare encoded content on request and publish atomic writes only after closing the file. */
async function writeFile(
  file: string,
  input: WriteData,
  options: WriteOptions
): Promise<WriteResult> {
  const { atomic, parents, ifChanged, native } = writeOptions(options);
  const { signal, encoding } = native;
  const compareStream = ifChanged && !isChunk(input);
  if (compareStream && !atomic) {
    throw new TypeError('Streaming writes with ifChanged require atomic: true');
  }
  const data = writeSource(input, signal);

  if (parents) await fsp.mkdir(path.dirname(file), { recursive: true });

  let previous: number | undefined;
  if (atomic || ifChanged) {
    const stats = await (atomic ? fsp.lstat(file) : fsp.stat(file)).catch(ignoreMissing);
    if (atomic) previous = atomicTargetMode(file, stats);

    const bytes = ifChanged && isChunk(data) && comparisonBytes(stats, data, encoding);
    if (bytes) {
      const current = await fsp.readFile(file, { signal }).catch(ignoreMissing);
      if (current?.equals(bytes)) return 'unchanged';
    }
  }

  signal?.throwIfAborted();
  if (atomic) {
    const matches = compareStream
      ? (temporary: string) => matchesTarget(file, temporary, signal)
      : undefined;
    return atomicWrite(file, data, previous, native, matches);
  }

  await fsp.writeFile(file, data, native);
  return 'written';
}

/** Perform the same byte comparison and replacement steps with synchronous filesystem calls. */
export function writeSync(
  file: string,
  data: WriteChunk,
  options: WriteOptions = {}
): WriteResult {
  const { atomic, parents, ifChanged, native } = writeOptions(options);
  const { signal, encoding } = native;

  if (parents) fs.mkdirSync(path.dirname(file), { recursive: true });

  let previous: number | undefined;
  if (atomic || ifChanged) {
    const stat = atomic ? fs.lstatSync : fs.statSync;
    const stats = ifPresentSync(() => stat(file));
    if (atomic) previous = atomicTargetMode(file, stats);

    const bytes = ifChanged && comparisonBytes(stats, data, encoding);
    if (bytes) {
      const current = ifPresentSync(() => fs.readFileSync(file));
      if (current?.equals(bytes)) return 'unchanged';
    }
  }

  signal?.throwIfAborted();
  if (atomic) atomicWriteSync(file, data, previous, native);
  else fs.writeFileSync(file, data, native);
  return 'written';
}
