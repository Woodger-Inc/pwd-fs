/**
 * Copy selected entries after validating the destination. The traversal creates
 * directories before their children and restores final modes on the way out.
 */

import type { FileSystemAdapter } from '../adapters/adapter';
import { checkOverlap } from '../internal/copy-paths';
import { checkDestination, checkDestinationSync, planCopy } from '../internal/copy-plan';
import { traverse, traverseSync, type Entry } from '../internal/traversal';
import type { CopyOptions } from '../types';
import {
  copyFile,
  copyFileSync,
  copyLink,
  copyLinkSync,
  createDirectory,
  createDirectorySync
} from './copy-entry';
import { copyRegularFile, copyRegularFileSync } from './copy-regular-file';
import { remove, removeSync } from './remove';

/** Check the selected tree before replacement and finalize directory modes after their children. */
export async function copy(
  io: FileSystemAdapter,
  pwd: string,
  src: string,
  dest: string,
  options: CopyOptions = {},
  parents = false
) {
  const plan = planCopy(io, src, dest, options, parents);
  if (!plan) return;

  const { tree, umask, replacement, destination, includeChild } = plan;
  const directoryModes = new WeakMap<Entry, number>();
  let target = dest;

  await traverse(io, src, tree, {
    includeChild,
    /** Finish checks at the root before changing the destination. */
    async enter(entry) {
      if (entry.depth === 0) {
        if (!plan.includeRoot(entry)) return false;
        target = await checkDestination(io, plan, entry);
      }

      if (tree.symlinks === 'follow') {
        checkOverlap(await io.promises.realpath(entry.path), target);
      }

      tree.signal?.throwIfAborted();
      if (plan.singleFile) {
        await copyRegularFile(io, pwd, entry, plan);
        return false;
      }
      if (entry.depth === 0 && replacement) {
        await remove(io, pwd, dest, replacement);
        tree.signal?.throwIfAborted();
      }

      if (entry.depth === 0 && parents) {
        await io.promises.mkdir(plan.parent, { recursive: true });
        tree.signal?.throwIfAborted();
      }

      const file = destination(entry.path);
      if (entry.stats.isDirectory()) {
        if (process.platform === 'win32') {
          await io.promises.mkdir(file);
        }
        else {
          directoryModes.set(entry, await createDirectory(io, entry, file, umask));
        }
      }
      else if (entry.stats.isSymbolicLink()) {
        await copyLink(io, entry.path, file);
      }
      else {
        await copyFile(io, entry, file, umask);
      }

      return true;
    },
    /** Restore the final mode only after all writes in this directory have settled. */
    async leave(entry) {
      const mode = directoryModes.get(entry);
      if (mode !== undefined && mode !== 0o700) {
        await io.promises.chmod(destination(entry.path), mode);
      }
    }
  });
}

/** Copy each selected branch serially after checking the final destination for overlap. */
export function copySync(
  io: FileSystemAdapter,
  pwd: string,
  src: string,
  dest: string,
  options: CopyOptions = {},
  parents = false
) {
  const plan = planCopy(io, src, dest, options, parents);
  if (!plan) return;

  const { tree, umask, replacement, destination, includeChild } = plan;
  const directoryModes = new WeakMap<Entry, number>();
  let target = dest;

  traverseSync(io, src, tree, {
    includeChild,
    /** Finish checks at the root before changing the destination. */
    enter(entry) {
      if (entry.depth === 0) {
        if (!plan.includeRoot(entry)) return false;
        target = checkDestinationSync(io, plan, entry);
      }

      if (tree.symlinks === 'follow') {
        checkOverlap(io.fs.realpathSync(entry.path), target);
      }

      tree.signal?.throwIfAborted();
      if (plan.singleFile) {
        copyRegularFileSync(io, pwd, entry, plan);
        return false;
      }
      if (entry.depth === 0 && replacement) {
        removeSync(io, pwd, dest, replacement);
      }

      if (entry.depth === 0 && parents) {
        io.fs.mkdirSync(plan.parent, { recursive: true });
      }

      const file = destination(entry.path);
      if (entry.stats.isDirectory()) {
        if (process.platform === 'win32') {
          io.fs.mkdirSync(file);
        }
        else {
          directoryModes.set(entry, createDirectorySync(io, entry, file, umask));
        }
      }
      else if (entry.stats.isSymbolicLink()) {
        copyLinkSync(io, entry.path, file);
      }
      else {
        copyFileSync(io, entry, file, umask);
      }

      return true;
    },
    /** Apply a restrictive directory mode only after processing its children. */
    leave(entry) {
      const mode = directoryModes.get(entry);
      if (mode !== undefined && mode !== 0o700) {
        io.fs.chmodSync(destination(entry.path), mode);
      }
    }
  });
}
