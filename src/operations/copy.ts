/**
 * Copy selected entries after validating the destination. The traversal creates
 * directories before their children and restores final modes on the way out.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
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
import { remove, removeSync } from './remove';

/** Check the selected tree before replacement and finalize directory modes after their children. */
export async function copy(
  pwd: string,
  src: string,
  dest: string,
  options: CopyOptions = {},
  parents = false
) {
  const plan = planCopy(src, dest, options, parents);
  if (!plan) return;

  const { tree, umask, replacement, destination, includeChild } = plan;
  const directoryModes = new WeakMap<Entry, number>();
  let target = dest;

  await traverse(src, tree, {
    includeChild,
    /** Finish checks at the root before changing the destination. */
    async enter(entry) {
      if (entry.depth === 0) {
        if (!plan.includeRoot()) return false;
        target = await checkDestination(plan, entry);
      }

      if (tree.symlinks === 'follow') {
        checkOverlap(await fsp.realpath(entry.path), target);
      }

      tree.signal?.throwIfAborted();
      if (entry.depth === 0 && replacement) {
        await remove(pwd, dest, replacement);
        tree.signal?.throwIfAborted();
      }

      if (entry.depth === 0 && parents) {
        await fsp.mkdir(plan.parent, { recursive: true });
        tree.signal?.throwIfAborted();
      }

      const file = destination(entry.path);
      if (entry.stats.isDirectory()) {
        if (process.platform === 'win32') {
          await fsp.mkdir(file);
        }
        else {
          directoryModes.set(entry, await createDirectory(entry, file, umask));
        }
      }
      else if (entry.stats.isSymbolicLink()) {
        await copyLink(entry.path, file);
      }
      else {
        await copyFile(entry, file, umask);
      }

      return true;
    },
    /** Restore the final mode only after all writes in this directory have settled. */
    async leave(entry) {
      const mode = directoryModes.get(entry);
      if (mode !== undefined && mode !== 0o700) {
        await fsp.chmod(destination(entry.path), mode);
      }
    }
  });
}

/** Copy each selected branch serially after checking the final destination for overlap. */
export function copySync(
  pwd: string,
  src: string,
  dest: string,
  options: CopyOptions = {},
  parents = false
) {
  const plan = planCopy(src, dest, options, parents);
  if (!plan) return;

  const { tree, umask, replacement, destination, includeChild } = plan;
  const directoryModes = new WeakMap<Entry, number>();
  let target = dest;

  traverseSync(src, tree, {
    includeChild,
    /** Finish checks at the root before changing the destination. */
    enter(entry) {
      if (entry.depth === 0) {
        if (!plan.includeRoot()) return false;
        target = checkDestinationSync(plan, entry);
      }

      if (tree.symlinks === 'follow') {
        checkOverlap(fs.realpathSync(entry.path), target);
      }

      tree.signal?.throwIfAborted();
      if (entry.depth === 0 && replacement) {
        removeSync(pwd, dest, replacement);
      }

      if (entry.depth === 0 && parents) {
        fs.mkdirSync(plan.parent, { recursive: true });
      }

      const file = destination(entry.path);
      if (entry.stats.isDirectory()) {
        if (process.platform === 'win32') {
          fs.mkdirSync(file);
        }
        else {
          directoryModes.set(entry, createDirectorySync(entry, file, umask));
        }
      }
      else if (entry.stats.isSymbolicLink()) {
        copyLinkSync(entry.path, file);
      }
      else {
        copyFileSync(entry, file, umask);
      }

      return true;
    },
    /** Apply a restrictive directory mode only after processing its children. */
    leave(entry) {
      const mode = directoryModes.get(entry);
      if (mode !== undefined && mode !== 0o700) {
        fs.chmodSync(destination(entry.path), mode);
      }
    }
  });
}
