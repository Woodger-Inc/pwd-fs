/**
 * Prefer native rename. On EXDEV, stage a complete copy next to the final
 * destination and publish it before removing any of the observed source entries.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { checkOverlap, checkParents } from '../internal/copy-paths';
import {
  ifPresentSync, ignoreMissing, realpathWithMissing, realpathWithMissingSync
} from '../internal/paths';
import {
  checkConcurrency, statEntry, statEntrySync, traversalOptions, traverse, traverseSync, type Entry
} from '../internal/traversal';
import type { MoveOptions } from '../types';
import { copy, copySync } from './copy';
import { checkRemoval } from './remove';

/** Validate both names before creating a destination parent or touching the source. */
function prepare(pwd: string, src: string, dest: string, options: MoveOptions) {
  const controls = traversalOptions(options);
  controls.signal?.throwIfAborted();
  checkRemoval(pwd, src, false);
  checkOverlap(src, dest);
  checkRemoval(pwd, dest, false);
  const parent = path.dirname(dest);
  const prefix = path.join(parent, '.pwd-fs-move-');
  const settings = process.platform === 'win32' ? controls : { ...controls, umask: 0 };
  const overwrite = options.overwrite === true;
  const parents = options.parents === true;
  return { parent, prefix, settings, signal: controls.signal, overwrite, parents };
}

/** Check parent aliases while keeping the last component of each path intact. */
function checkPaths(
  pwd: string, src: string, dest: string, sourceParent: string, targetParent: string
) {
  const target = checkParents(src, dest, sourceParent, targetParent);
  checkRemoval(pwd, path.join(sourceParent, path.basename(src)), false, src);
  checkRemoval(pwd, target, false, dest);
}

/** Two names for one inode can make a successful native rename a silent no-op. */
function checkTarget(
  src: fs.BigIntStats, dest: string, target: fs.BigIntStats | undefined, overwrite: boolean
) {
  if (target && (!overwrite || (src.dev === target.dev && src.ino === target.ino))) {
    throw Object.assign(new Error('Destination already exists: ' + dest), {
      code: 'EEXIST', path: dest
    });
  }
}

/** Avoid treating devices, sockets or pipes as byte streams on a different volume. */
function supported({ path, stats }: Entry) {
  if (!stats.isFile() && !stats.isDirectory() && !stats.isSymbolicLink()) {
    throw Object.assign(new Error('Unsupported entry for cross-device move: ' + path), {
      code: 'ENOTSUP', path
    });
  }
}

/** Removing children changes directory timestamps and can change hard link counts. */
function unchanged(entry: Entry, current: fs.BigIntStats, cleaning = false) {
  const { stats } = entry;
  if (stats.ino !== current.ino || stats.dev !== current.dev
    || (!cleaning && stats.ctimeNs !== current.ctimeNs)
    || (!stats.isDirectory() && (current.mtimeNs !== stats.mtimeNs || current.size !== stats.size))) {
    throw Object.assign(new Error('Move source changed: ' + entry.path), {
      code: 'ERR_FS_MOVE_CHANGED', path: entry.path
    });
  }
}

/** Report publication separately from a failure to finish source cleanup. */
function incomplete(src: string, dest: string, cause: unknown) {
  return Object.assign(new Error('Destination published but source cleanup failed', { cause }), {
    code: 'ERR_FS_MOVE_INCOMPLETE', path: src, dest
  });
}

/** A different filesystem is the only reason to fall back to copying. */
function crossDevice(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 'EXDEV';
}

/** Preserve symbolic links and publish with a rename local to the destination filesystem. */
export async function move(pwd: string, src: string, dest: string, options: MoveOptions = {}) {
  const context = prepare(pwd, src, dest, options);
  const { parent, prefix, settings, signal, overwrite, parents } = context;
  checkConcurrency(settings.concurrency);
  const source = await statEntry(src, 'preserve');
  const sourceParent = await fsp.realpath(path.dirname(src));
  const targetParent = await realpathWithMissing(parent);
  checkPaths(await realpathWithMissing(pwd), src, dest, sourceParent, targetParent);
  if (source.isSymbolicLink() && overwrite) {
    const target = await fsp.realpath(src).catch(ignoreMissing);
    if (target) checkOverlap(target, path.join(targetParent, path.basename(dest)));
  }
  signal?.throwIfAborted();
  if (parents) await fsp.mkdir(parent, { recursive: true });

  async function publish(file: string) {
    checkTarget(source, dest, await statEntry(dest, 'preserve').catch(ignoreMissing), overwrite);
    signal?.throwIfAborted();
    await fsp.rename(file, dest);
  }

  try {
    await publish(src);
    return;
  }
  catch (error) {
    if (!crossDevice(error)) throw error;
  }

  unchanged({ path: src, stats: source, depth: 0 }, await statEntry(src, 'preserve'));
  const entries: Entry[] = [];
  await traverse(src, settings, {
    async enter(entry) { supported(entry); },
    async leave(entry) { entries.push(entry); }
  });
  await using stage = await fsp.mkdtempDisposable(prefix);
  const file = path.join(stage.path, 'entry');
  await copy(pwd, src, file, settings);
  for (const entry of entries) {
    signal?.throwIfAborted();
    unchanged(entry, await statEntry(entry.path, 'preserve'));
  }
  await publish(file);
  try {
    // Finish cleanup after publication even if the caller cancels at this point.
    for (const entry of entries) {
      unchanged(entry, await statEntry(entry.path, 'preserve'), true);
      if (entry.stats.isDirectory()) await fsp.rmdir(entry.path);
      else await fsp.unlink(entry.path);
    }
  }
  catch (cause) {
    throw incomplete(src, dest, cause);
  }
}

/** Apply the same staging and cleanup rules without scheduling any asynchronous work. */
export function moveSync(pwd: string, src: string, dest: string, options: MoveOptions = {}) {
  const context = prepare(pwd, src, dest, options);
  const { parent, prefix, settings, signal, overwrite, parents } = context;
  const source = statEntrySync(src, 'preserve');
  const sourceParent = fs.realpathSync(path.dirname(src));
  const targetParent = realpathWithMissingSync(parent);
  checkPaths(realpathWithMissingSync(pwd), src, dest, sourceParent, targetParent);
  if (source.isSymbolicLink() && overwrite) {
    const target = ifPresentSync(() => fs.realpathSync(src));
    if (target) checkOverlap(target, path.join(targetParent, path.basename(dest)));
  }
  signal?.throwIfAborted();
  if (parents) fs.mkdirSync(parent, { recursive: true });

  function publish(file: string) {
    checkTarget(source, dest, ifPresentSync(() => statEntrySync(dest, 'preserve')), overwrite);
    signal?.throwIfAborted();
    fs.renameSync(file, dest);
  }

  try {
    publish(src);
    return;
  }
  catch (error) {
    if (!crossDevice(error)) throw error;
  }

  unchanged({ path: src, stats: source, depth: 0 }, statEntrySync(src, 'preserve'));
  const entries: Entry[] = [];
  traverseSync(src, settings, {
    enter: supported,
    leave(entry) { entries.push(entry); }
  });
  using stage = fs.mkdtempDisposableSync(prefix);
  const file = path.join(stage.path, 'entry');
  copySync(pwd, src, file, settings);
  for (const entry of entries) {
    signal?.throwIfAborted();
    unchanged(entry, statEntrySync(entry.path, 'preserve'));
  }
  publish(file);
  try {
    for (const entry of entries) {
      unchanged(entry, statEntrySync(entry.path, 'preserve'), true);
      if (entry.stats.isDirectory()) fs.rmdirSync(entry.path);
      else fs.unlinkSync(entry.path);
    }
  }
  catch (cause) {
    throw incomplete(src, dest, cause);
  }
}
