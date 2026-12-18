/**
 * Module synchronous recursive filesystem algorithms.
 *
 * Allowed here:
 * - mirroring recursive filesystem behavior for `{ sync: true }` calls;
 * - applying replace-before-copy and permission rules synchronously;
 * - sharing only option shapes with the asynchronous recursive module.
 *
 * This file must not contain Promise or callback orchestration.
 */

import fs from 'node:fs';
import path from 'node:path';
import { checkCopyPathsSync } from './copy-paths';
import type { ICopyOptions } from './recurse-io';

/**
 * Synchronous counterpart of the recursive chmod implementation.
 */
export function chmodSync(src: string, mode: number) {
  const stats = fs.statSync(src);

  if (stats.isDirectory()) {
    const list = fs.readdirSync(src);

    for (const loc of list) {
      chmodSync(path.join(src, loc), mode);
    }
  }

  fs.chmodSync(src, mode);
}

/**
 * Synchronous counterpart of the recursive chown implementation.
 */
export function chownSync(src: string, uid: number | undefined, gid: number | undefined) {
  const stats = fs.statSync(src);
  // `0` is a valid uid/gid, so only nullish values mean "preserve current owner".
  const nextUid = uid ?? stats.uid;
  const nextGid = gid ?? stats.gid;

  if (stats.isDirectory()) {
    const list = fs.readdirSync(src);

    for (const loc of list) {
      chownSync(path.join(src, loc), uid, gid);
    }
  }

  fs.chownSync(src, nextUid, nextGid);
}

/**
 * Synchronously copies a file system node into the target directory.
 */
export function copySync(src: string, dir: string, options: ICopyOptions) {
  const stat = fs.statSync(src);
  const loc = path.basename(src);
  const dest = path.join(dir, loc);

  if (dest === src) {
    throw new Error(`Source and destination are identical: ${src}`);
  }

  if (options.filter && options.filter(src, dest) === false) {
    return;
  }

  const list = stat.isDirectory() ? fs.readdirSync(src) : undefined;
  if (list || options.overwrite) {
    checkCopyPathsSync(src, dir);
  }

  if (options.overwrite) {
    // Remove the entry even when it is a link whose target is missing.
    fs.rmSync(dest, { recursive: true, force: true });
  }

  if (list) {
    const mode = 0o777 & ~options.umask;
    fs.mkdirSync(dest, { mode: process.platform === 'win32' ? mode : 0o700 });

    for (const loc of list) {
      copySync(path.join(src, loc), dest, options);
    }

    if (process.platform !== 'win32') {
      fs.chmodSync(dest, mode);
    }
  }
  else {
    fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(dest, 0o666 & ~options.umask);
  }
}

/**
 * Synchronously removes files, directories, and symlinks without following links.
 */
export function removeSync(src: string) {
  fs.rmSync(src, { recursive: true, force: false });
}

/**
 * Synchronously removes all entries inside a directory while preserving it.
 */
export function emptyDirSync(src: string) {
  const list = fs.readdirSync(src);

  for (const loc of list) {
    fs.rmSync(path.join(src, loc), { recursive: true, force: false });
  }
}

/**
 * Synchronously creates a directory tree using permissions derived from umask.
 */
export function mkdirSync(dir: string, umask: number) {
  const mode = 0o777 & ~umask;
  const createMode = process.platform === 'win32' ? mode : 0o700;
  const firstCreated = fs.mkdirSync(dir, { recursive: true, mode: createMode });
  if (!firstCreated || process.platform === 'win32') {
    return;
  }

  // Match the UTF-8 path returned by mkdir even for unpaired surrogates.
  dir = Buffer.from(dir).toString();
  while (dir.startsWith(firstCreated + path.sep)) {
    fs.chmodSync(dir, mode);
    dir = path.dirname(dir);
  }
  fs.chmodSync(firstCreated, mode);
}
