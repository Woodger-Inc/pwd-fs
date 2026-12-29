/** Locate a suffix in reverse, then read forwards through an open file on the selected volume. */

import type { BigIntStats } from 'node:fs';
import type { AdapterHandle, FileSystemAdapter } from '../adapters/adapter';
import type { TailOptions } from '../types';
import { ignoreMissing } from './paths';
import { readBlock } from './read-block';
import { tailWait } from './tail-wait';

const blockSize = 64 * 1024;
const sampleSize = 64;

/** A live tail counts only terminated lines. A finite tail also counts a final fragment. */
async function startOffset(
  handle: AdapterHandle,
  buffer: Buffer,
  size: number,
  lines: number,
  follow: boolean,
  signal: AbortSignal
) {
  if (!follow && lines === 0) return size;
  let end = size;
  while (end > 0) {
    const start = Math.max(0, end - buffer.length);
    const block = await readBlock(handle, buffer.subarray(0, end - start), signal, start);
    if (end === size && !follow && block.at(-1) !== 10) lines--;
    let cursor = block.length;
    while (cursor > 0) {
      cursor = block.lastIndexOf(10, cursor - 1);
      if (cursor < 0) break;
      if (lines-- === 0) return start + cursor + 1;
    }
    end = start;
  }
  return 0;
}

/** Reject non-seekable entries before opening a pipe that could wait forever for a writer. */
function fileSize(file: string, stats: BigIntStats) {
  if (!stats.isFile()) {
    throw Object.assign(new Error('Expected a regular file: ' + file), {
      code: stats.isDirectory() ? 'EISDIR' : 'EINVAL', path: file
    });
  }
  const size = Number(stats.size);
  if (!Number.isSafeInteger(size)) throw new RangeError('File exceeds safe byte positions: ' + file);
  return size;
}

/** An unlinked memory inode can be reused while the old handle is still open. */
function sameEntry(open: BigIntStats, named: BigIntStats | undefined) {
  return named !== undefined && open.nlink > 0n && named.dev === open.dev && named.ino === open.ino;
}

/** Keep the last bytes across short appends, including a separately written LF. */
function remember(previous: Buffer, block: Buffer) {
  if (block.length >= sampleSize) return Buffer.from(block.subarray(-sampleSize));
  return Buffer.concat([previous.subarray(block.length - sampleSize), block]);
}

/** Check for truncation followed by rapid regrowth past the old position. */
async function overwritten(
  handle: AdapterHandle,
  offset: number,
  sample: Buffer,
  buffer: Buffer,
  signal: AbortSignal
) {
  if (sample.length === 0) return false;
  const at = offset - sample.length;
  const current = await readBlock(handle, buffer.subarray(0, sample.length), signal, at);
  return !sample.equals(current);
}

/**
 * Each block is valid until the next read. An empty block flushes a finite
 * file. A null block discards partial input after truncation or rotation.
 */
export async function* tailBlocks(
  io: FileSystemAdapter,
  file: string,
  { lines = 10, follow = false, pollInterval = 1000 }: TailOptions,
  signal: AbortSignal
) {
  signal.throwIfAborted();
  if (!Number.isSafeInteger(lines) || lines < 0) {
    throw new RangeError('lines must be a non-negative safe integer');
  }
  if (typeof follow !== 'boolean') throw new TypeError('follow must be a boolean');
  if (!Number.isInteger(pollInterval) || pollInterval < 1 || pollInterval > 2147483647) {
    throw new RangeError('pollInterval must be an integer between 1 and 2147483647 milliseconds');
  }

  const buffer = Buffer.allocUnsafe(blockSize);
  using changes = follow ? tailWait(io, file, pollInterval, signal) : undefined;
  let initial = true;
  for (;;) {
    signal.throwIfAborted();
    const lookup = io.promises.stat(file, { bigint: true });
    const named = await (changes ? lookup.catch(ignoreMissing) : lookup);
    if (!named) {
      initial = false;
      await changes!.wait();
      continue;
    }
    const size = fileSize(file, named);
    signal.throwIfAborted();
    const opening = io.promises.open(file, 'r');
    await using handle = await (changes ? opening.catch(ignoreMissing) : opening);
    if (!handle) {
      initial = false;
      continue;
    }

    const opened = await handle.stat({ bigint: true });
    let end = fileSize(file, opened);
    // For a live reader, bytes appended since the first lookup count as new.
    // A finite reader always selects the suffix of the file it actually opened.
    if (initial && follow) {
      if (sameEntry(opened, named)) end = Math.min(size, end);
      else initial = false;
    }
    let offset = initial ? await startOffset(handle, buffer, end, lines, follow, signal) : 0;
    initial = false;

    // Include bytes immediately before a short initial suffix or a zero-line start.
    let sample = Buffer.alloc(0);
    if (changes && offset > 0 && end - offset < sampleSize) {
      const start = Math.max(0, offset - sampleSize);
      sample = Buffer.from(await readBlock(handle, buffer.subarray(0, offset - start), signal, start));
    }
    let rotated = false;
    for (;;) {
      while (offset < end) {
        const chunk = buffer.subarray(0, Math.min(end - offset, buffer.length));
        const block = await readBlock(handle, chunk, signal, offset);
        if (block.length === 0) break;
        offset += block.length;
        if (changes) sample = remember(sample, block);
        yield block;
      }
      if (!changes) {
        yield Buffer.alloc(0);
        return;
      }
      if (rotated) break;

      // Drain completed records visible on the old handle at the time of rotation.
      signal.throwIfAborted();
      const current = await io.promises.stat(file, { bigint: true }).catch(ignoreMissing);
      const active = await handle.stat({ bigint: true });
      rotated = !sameEntry(active, current);
      end = fileSize(file, active);
      if (end < offset || await overwritten(handle, offset, sample, buffer, signal)) {
        if (rotated) break;
        offset = 0;
        sample = Buffer.alloc(0);
        yield null;
      }
      if (!rotated && offset === end) await changes.wait();
    }
    yield null;
  }
}
