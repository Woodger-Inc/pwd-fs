/**
 * Hash and compare raw bytes using one reusable buffer per open file.
 * Only EOF ends a partial block, so unequal read sizes never shift a comparison.
 */

import { createHash } from 'node:crypto';
import fs, { type BigIntStats } from 'node:fs';
import fsp, { type FileHandle } from 'node:fs/promises';
import { openSync } from '../internal/open-sync';
import type { EqualsOptions, HashOptions } from '../types';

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
async function readBlock(handle: FileHandle, buffer: Buffer, signal?: AbortSignal) {
  let offset = 0;
  while (offset < buffer.length) {
    signal?.throwIfAborted();
    const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, null);
    if (bytesRead === 0) break;
    offset += bytesRead;
  }
  signal?.throwIfAborted();
  return offset === buffer.length ? buffer : buffer.subarray(0, offset);
}

/** Keep blocking reads aligned at the same byte boundaries as asynchronous reads. */
function readBlockSync(fd: number, buffer: Buffer, signal?: AbortSignal) {
  let offset = 0;
  while (offset < buffer.length) {
    signal?.throwIfAborted();
    const length = fs.readSync(fd, buffer, offset, buffer.length - offset, null);
    if (length === 0) break;
    offset += length;
  }
  return offset === buffer.length ? buffer : buffer.subarray(0, offset);
}

/** Feed the digest in file order, including any final partial block. */
export async function hash(file: string, options: string | HashOptions = {}) {
  const { hasher, encoding, signal } = settings(options);
  await using handle = await fsp.open(file, 'r');
  const buffer = Buffer.allocUnsafe(blockSize);

  for (;;) {
    const block = await readBlock(handle, buffer, signal);
    hasher.update(block);
    if (block.length < blockSize) return hasher.digest(encoding);
  }
}

/** Compute the same digest without scheduling asynchronous reads. */
export function hashSync(file: string, options: string | HashOptions = {}) {
  const { hasher, encoding, signal } = settings(options);
  using handle = openSync(file, 'r');
  const buffer = Buffer.allocUnsafe(blockSize);

  for (;;) {
    const block = readBlockSync(handle.fd, buffer, signal);
    hasher.update(block);
    if (block.length < blockSize) return hasher.digest(encoding);
  }
}

/** A size mismatch rules out equal regular files. Other entries must still be read. */
function differentSizes(left: BigIntStats, right: BigIntStats) {
  return left.isFile() && right.isFile() && left.size !== right.size;
}

/** Compare the opened files up to the first difference or simultaneous EOF. */
export async function equals(left: string, right: string, { signal }: EqualsOptions = {}) {
  signal?.throwIfAborted();
  await using first = await fsp.open(left, 'r');
  signal?.throwIfAborted();
  await using second = await fsp.open(right, 'r');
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
export function equalsSync(left: string, right: string, { signal }: EqualsOptions = {}) {
  signal?.throwIfAborted();
  using first = openSync(left, 'r');
  using second = openSync(right, 'r');
  const a = fs.fstatSync(first.fd, { bigint: true });
  const b = fs.fstatSync(second.fd, { bigint: true });
  if (differentSizes(a, b)) return false;

  const leftBuffer = Buffer.allocUnsafe(blockSize);
  const rightBuffer = Buffer.allocUnsafe(blockSize);
  for (;;) {
    const block = readBlockSync(first.fd, leftBuffer, signal);
    if (!block.equals(readBlockSync(second.fd, rightBuffer, signal))) return false;
    if (block.length < blockSize) return true;
  }
}
