import path from 'node:path';
import type { Directory } from '../types';

export function targetIn(source: string, directory: Directory, resolve: (file: string) => string) {
  const base = typeof directory === 'string' ? directory : directory.pwd;
  return path.join(resolve(base), path.basename(source));
}

function contains(parent: string, entry: string) {
  const relative = path.relative(parent, entry);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

export function checkOverlap(source: string, target: string) {
  if (contains(source, target) || contains(target, source)) {
    throw Object.assign(new Error('Source and destination overlap: ' + source + ' and ' + target), {
      code: 'ERR_FS_PATH_OVERLAP', path: source, dest: target
    });
  }
}

// Resolve both parents but leave the last component intact. Replacement
// operates on a destination link itself, even when its target is missing.
export function checkParents(src: string, dest: string, sourceParent: string, targetParent: string) {
  const source = path.join(sourceParent, path.basename(src));
  const target = path.join(targetParent, path.basename(dest));
  checkOverlap(src, dest);
  checkOverlap(source, target);
  checkOverlap(src, target);
  checkOverlap(source, dest);
  return target;
}
