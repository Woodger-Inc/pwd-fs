/**
 * Visit each regular file once. Only files with multiple links need to wait
 * until the end of the scan to choose a stable name among included entries.
 */

import type { BigIntStats } from 'node:fs';
import type { FileSystemAdapter } from '../adapters/adapter';
import { exclusions } from '../internal/exclude';
import { traversalOptions, traverse, traverseSync, type Entry } from '../internal/traversal';
import type { ScanOptions } from '../types';

interface FileVisitor {
  record(file: string, stats: BigIntStats): void;
  prefer?(file: string, previous: string): boolean;
}

/** Preserve exact identities and sizes until a byte count crosses the public API. */
export function byteCount(size: bigint) {
  if (size > Number.MAX_SAFE_INTEGER) throw new RangeError('Byte count exceeds Number.MAX_SAFE_INTEGER');
  return Number(size);
}

/** Apply exclusions before looking up file identities, including for hard links. */
function inventory(root: string, options: ScanOptions, { record, prefer }: FileVisitor) {
  const excluded = exclusions(root, options.exclude);
  const links = new Map<string, { file: string; stats: BigIntStats }>();
  const controls = traversalOptions(options);

  function enter({ path: file, depth, stats }: Entry) {
    if (!depth && !stats.isDirectory()) {
      throw Object.assign(new Error('Expected a directory: ' + root), { code: 'ENOTDIR', path: root });
    }
    if (!stats.isFile()) return;
    if (stats.nlink === 1n) return record(file, stats);

    const key = stats.dev.toString() + ':' + stats.ino.toString();
    const previous = links.get(key);
    if (!previous || prefer?.(file, previous.file)) links.set(key, { file, stats });
  }

  function finish() {
    controls.signal?.throwIfAborted();
    for (const { file, stats } of links.values()) record(file, stats);
  }

  return { controls, includeChild: (file: string) => !excluded(file), enter, finish };
}

/** Read only metadata, sharing the traversal budget across subdirectories. */
export async function scanFiles(io: FileSystemAdapter, root: string, options: ScanOptions, visitor: FileVisitor) {
  const { controls, includeChild, enter, finish } = inventory(root, options, visitor);
  await traverse(io, root, controls, {
    includeChild,
    async enter(entry) {
      enter(entry);
    }
  });
  finish();
  return controls;
}

/** Visit the same set of files serially. */
export function scanFilesSync(io: FileSystemAdapter, root: string, options: ScanOptions, visitor: FileVisitor) {
  const { controls, includeChild, enter, finish } = inventory(root, options, visitor);
  traverseSync(io, root, controls, { includeChild, enter });
  finish();
  return controls;
}

/** Sum logical lengths without retaining a listing of single-link files. */
export async function directorySize(io: FileSystemAdapter, root: string, options: ScanOptions = {}) {
  let total = 0n;
  await scanFiles(io, root, options, { record(_, stats) { total += stats.size; } });
  return byteCount(total);
}

/** Sum logical lengths using blocking metadata calls. */
export function directorySizeSync(io: FileSystemAdapter, root: string, options: ScanOptions = {}) {
  let total = 0n;
  scanFilesSync(io, root, options, { record(_, stats) { total += stats.size; } });
  return byteCount(total);
}
