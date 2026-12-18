/**
 * Checks copy paths before either traversal can create or replace a target.
 * Target replacement and traversal belong to the recursive IO modules.
 */

import fs, { NoParamCallback } from 'node:fs';
import path from 'node:path';

function contains(parent: string, entry: string) {
  const relative = path.relative(parent, entry);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function copyConflict(src: string, dir: string, realSrc: string, sourceParent: string, targetParent: string) {
  const name = path.basename(src);
  // Copy reads through source links, but overwrite removes the target entry itself.
  const sources = [src, path.join(sourceParent, name), realSrc];
  const targets = [path.join(dir, name), path.join(targetParent, name)];

  for (const source of sources) {
    for (const target of targets) {
      if (contains(source, target) || contains(target, source)) {
        return new Error(`Source and destination overlap: ${src} and ${path.join(dir, name)}`);
      }
    }
  }

  return null;
}

export function checkCopyPaths(src: string, dir: string, callback: NoParamCallback) {
  fs.realpath(dir, (err, targetParent) => {
    if (err) return callback(err);

    fs.realpath(src, (err, realSrc) => {
      if (err) return callback(err);

      fs.realpath(path.dirname(src), (err, sourceParent) => {
        if (err) return callback(err);

        callback(copyConflict(src, dir, realSrc, sourceParent, targetParent));
      });
    });
  });
}

export function checkCopyPathsSync(src: string, dir: string) {
  const error = copyConflict(
    src, dir, fs.realpathSync(src), fs.realpathSync(path.dirname(src)), fs.realpathSync(dir)
  );
  if (error) {
    throw error;
  }
}
