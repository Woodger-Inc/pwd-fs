/**
 * Computes the final copy destination and rejects overlap between source and target.
 * The copy operation resolves parent links and decides when replacement may start.
 * These checks only compare paths and never modify entries.
 */

import path from 'node:path';
import { destinationPath, type FileSystemAdapter } from '../adapters/adapter';
import type { Directory } from '../types';
import { contains } from './paths';

/** Keep the source basename when copying into a path or another context. */
export function targetIn(
  io: FileSystemAdapter,
  source: string,
  directory: Directory,
  resolve: (file: string) => string
) {
  const base = destinationPath(io, directory);
  return path.join(resolve(base), path.basename(source));
}

/** Reject equality and containment in either direction before changing the destination. */
export function checkOverlap(source: string, target: string) {
  if (contains(source, target) || contains(target, source)) {
    throw Object.assign(new Error('Source and destination overlap: ' + source + ' and ' + target), {
      code: 'ERR_FS_PATH_OVERLAP', path: source, dest: target
    });
  }
}

// Compare resolved parents with the last component intact. Replacement operates
// on a destination link itself, even when its target is missing.
export function checkParents(
  src: string,
  dest: string,
  sourceParent: string,
  targetParent: string
) {
  const source = path.join(sourceParent, path.basename(src));
  const target = path.join(targetParent, path.basename(dest));

  checkOverlap(source, target);
  checkOverlap(src, target);
  checkOverlap(source, dest);

  return target;
}
