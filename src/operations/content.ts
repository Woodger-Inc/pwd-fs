/**
 * Hash and compare raw bytes using one reusable buffer per open file.
 * Only EOF ends a partial block, so unequal read sizes never shift a comparison.
 */

import { constants } from 'node:buffer';
import { createHash } from 'node:crypto';
import type { BigIntStats } from 'node:fs';
import type { AdapterHandle, FileSystemAdapter } from '../adapters/adapter';
import { openSync } from '../internal/open-sync';
import type { EqualsOptions, HashOptions, ReadRangeOptions } from '../types';

const blockSize = 64 * 1024;

/** Validate the digest settings before opening the file. */
function settings(options: string | HashOptions) {
  const { algorithm = 'sha256', encoding = 'hex', signal } =
    typeof options === 'string' ? { algorithm: options } : options;
  signal?.throwIfAborted();
  if (encoding !== 'hex' && encoding !== 'base64' && encoding !== 'base64url') {
    throw new TypeError('Expected hex, base64 or base64url for the digest encoding');
  }

  return { hasher: createHash(algorithm), encoding, signal };
}

/** Fill a block across short reads and expose only the initialized bytes. */
async function readBlock(
  handle: AdapterHandle,
  buffer: Buffer,
  signal?: AbortSignal,
  position?: number
) {
  let offset = 0;
  while (offset < buffer.length) {
    signal?.throwIfAborted();
    const at = position === undefined ? null : position + offset;
    const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, at);
    if (bytesRead === 0) break;
    offset += bytesRead;
  }
  signal?.throwIfAborted();
  return offset === buffer.length ? buffer : buffer.subarray(0, offset);
}

/** Keep blocking reads aligned at the same byte boundaries as asynchronous reads. */
function readBlockSync(
  io: FileSystemAdapter,
  fd: number,
  buffer: Buffer,
  signal?: AbortSignal,
  position?: number
) {
  let offset = 0;
  while (offset < buffer.length) {
    signal?.throwIfAborted();
    const at = position === undefined ? null : position + offset;
    const length = io.fs.readSync(fd, buffer, offset, buffer.length - offset, at);
    if (length === 0) break;
    offset += length;
  }
  return offset === buffer.length ? buffer : buffer.subarray(0, offset);
}

/** Feed the digest in file order, including any final partial block. */
export async function hash(
  io: FileSystemAdapter,
  file: string,
  options: string | HashOptions = {}
) {
  const { hasher, encoding, signal } = settings(options);
  await using handle = await io.promises.open(file, 'r');
  const buffer = Buffer.allocUnsafe(blockSize);

  for (;;) {
    const block = await readBlock(handle, buffer, signal);
    hasher.update(block);
    if (block.length < blockSize) return hasher.digest(encoding);
  }
}

/** Compute the same digest without scheduling asynchronous reads. */
export function hashSync(io: FileSystemAdapter, file: string, options: string | HashOptions = {}) {
  const { hasher, encoding, signal } = settings(options);
  using handle = openSync(io, file, 'r');
  const buffer = Buffer.allocUnsafe(blockSize);

  for (;;) {
    const block = readBlockSync(io, handle.fd, buffer, signal);
    hasher.update(block);
    if (block.length < blockSize) return hasher.digest(encoding);
  }
}

/** A size mismatch rules out equal regular files. Other entries must still be read. */
function differentSizes(left: BigIntStats, right: BigIntStats) {
  return left.isFile() && right.isFile() && left.size !== right.size;
}

/** Compare the opened files up to the first difference or simultaneous EOF. */
export async function equals(
  io: FileSystemAdapter,
  left: string,
  right: string,
  { signal }: EqualsOptions = {}
) {
  signal?.throwIfAborted();
  await using first = await io.promises.open(left, 'r');
  signal?.throwIfAborted();
  await using second = await io.promises.open(right, 'r');
  const a = await first.stat({ bigint: true });
  const b = await second.stat({ bigint: true });
  signal?.throwIfAborted();
  if (differentSizes(a, b)) return false;

  const leftBuffer = Buffer.allocUnsafe(blockSize);
  const rightBuffer = Buffer.allocUnsafe(blockSize);
  for (;;) {
    const block = await readBlock(first, leftBuffer, signal);
    if (!block.equals(await readBlock(second, rightBuffer, signal))) return false;
    if (block.length < blockSize) return true;
  }
}

/** Stop on the first differing block and close both descriptors on every exit. */
export function equalsSync(
  io: FileSystemAdapter,
  left: string,
  right: string,
  { signal }: EqualsOptions = {}
) {
  signal?.throwIfAborted();
  using first = openSync(io, left, 'r');
  using second = openSync(io, right, 'r');
  const a = io.fs.fstatSync(first.fd, { bigint: true });
  const b = io.fs.fstatSync(second.fd, { bigint: true });
  if (differentSizes(a, b)) return false;

  const leftBuffer = Buffer.allocUnsafe(blockSize);
  const rightBuffer = Buffer.allocUnsafe(blockSize);
  for (;;) {
    const block = readBlockSync(io, first.fd, leftBuffer, signal);
    if (!block.equals(readBlockSync(io, second.fd, rightBuffer, signal))) return false;
    if (block.length < blockSize) return true;
  }
}

/** Validate byte positions before opening the file or allocating a buffer. */
function range({ offset = 0, length, signal }: ReadRangeOptions) {
  signal?.throwIfAborted();
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 0
    || length > constants.MAX_LENGTH || !Number.isSafeInteger(offset + length)) {
    throw new RangeError('Expected a valid non-negative byte offset and length');
  }
  return { offset, length, signal };
}

/** Limit large allocations to the bytes available on the opened file. */
function rangeBuffer(offset: number, length: number, size?: number) {
  return Buffer.alloc(size === undefined ? length : Math.max(0, Math.min(length, size - offset)));
}

/** Read a positional slice without allocating a buffer for the preceding bytes. */
export async function readRange(io: FileSystemAdapter, file: string, options: ReadRangeOptions) {
  const { offset, length, signal } = range(options);
  await using handle = await io.promises.open(file, 'r');
  const size = length > blockSize ? (await handle.stat()).size : undefined;
  return await readBlock(handle, rangeBuffer(offset, length, size), signal, offset);
}

/** Close the descriptor even on short reads, cancellation and allocation errors. */
export function readRangeSync(io: FileSystemAdapter, file: string, options: ReadRangeOptions) {
  const { offset, length, signal } = range(options);
  using handle = openSync(io, file, 'r');
  const size = length > blockSize ? io.fs.fstatSync(handle.fd).size : undefined;
  return readBlockSync(io, handle.fd, rangeBuffer(offset, length, size), signal, offset);
}
