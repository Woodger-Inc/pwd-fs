/**
 * Visits entries for recursive operations, enforcing link policy, cycle detection
 * and a shared concurrency limit. Visitors own all mutations. The walk iterators
 * share classification and cycle checks but control their own lazy descent.
 */

import type { BigIntStats, Dirent } from 'node:fs';
import path from 'node:path';
import type { FileSystemAdapter } from '../adapters/adapter';
import type { EntryType, SymlinkPolicy, TraversalOptions } from '../types';
import { normalizeError } from './normalize-error';
import { ignoreMissing } from './paths';

export interface TreeOptions extends TraversalOptions {
  recursive?: boolean;
  symlinks?: SymlinkPolicy;
}

export interface Entry {
  path: string;
  stats: BigIntStats;
  depth: number;
}

/** Let each operation choose its own recursion and link policy. */
export function traversalOptions({ signal, concurrency }: TraversalOptions) {
  return {
    ...(signal && { signal }),
    ...(concurrency !== undefined && { concurrency })
  };
}

interface Visitor<T> {
  /** A forced removal can lose an entry between readdir and lstat. Keep processing its siblings. */
  ignoreMissing?: boolean;
  includeChild?: (file: string) => boolean;
  enter?: (entry: Entry) => T;
  leave?: (entry: Entry) => T;
}

/** Keep device and inode numbers exact so distinct 64-bit file IDs cannot look like a cycle. */
export function statEntry(io: FileSystemAdapter, file: string, symlinks: SymlinkPolicy) {
  const stat = symlinks === 'follow' ? io.promises.stat : io.promises.lstat;
  return stat(file, { bigint: true });
}

/** Apply the same link policy and preserve the full file ID during synchronous traversal. */
export function statEntrySync(io: FileSystemAdapter, file: string, symlinks: SymlinkPolicy) {
  const stat = symlinks === 'follow' ? io.fs.statSync : io.fs.lstatSync;
  return stat(file, { bigint: true });
}

/** Use the same classification for stat results and native glob directory entries. */
export function entryType(entry: BigIntStats | Dirent): EntryType {
  if (entry.isFile()) return 'file';
  if (entry.isDirectory()) return 'directory';
  if (entry.isSymbolicLink()) return 'symlink';
  return 'other';
}

/** Reject unsupported link handling before any visitor can modify the tree. */
export function checkPolicy(policy: SymlinkPolicy) {
  if (policy !== 'follow' && policy !== 'preserve' && policy !== 'skip') {
    throw new TypeError('Unknown symbolic link policy');
  }
}

// Only ancestors count as cycles. Independent links to the same tree are valid.
export function descend(entry: Entry, ancestors: readonly BigIntStats[]): readonly BigIntStats[] {
  const { dev, ino } = entry.stats;

  if (ancestors.some(parent => parent.dev === dev && parent.ino === ino)) {
    throw Object.assign(new Error('Symbolic link cycle at ' + entry.path), {
      code: 'ELOOP', path: entry.path
    });
  }

  return [...ancestors, entry.stats];
}

/** Reject invalid async limits before a caller starts any optional traversal. */
export function checkConcurrency(concurrency = 8) {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) {
    throw new RangeError('concurrency must be a positive integer');
  }
}

/** Share one concurrency budget across branches and drain active work before reporting failure. */
export async function traverse(
  io: FileSystemAdapter,
  root: string,
  options: TreeOptions,
  visitor: Visitor<Promise<boolean | void>>
) {
  const { signal, symlinks = 'preserve', concurrency = 8, recursive = true } = options;

  checkPolicy(symlinks);
  checkConcurrency(concurrency);

  let failure: Error | undefined;

  /** Stop new work on cancellation or the first failure reported by another branch. */
  const check = () => {
    if (failure) throw failure;
    signal?.throwIfAborted();
  };

  /** Apply child selection before stat, then bracket descent with the visitor hooks. */
  async function visitEntry(
    file: string,
    parents: readonly BigIntStats[],
    budget: number
  ): Promise<void> {
    check();
    if (parents.length && visitor.includeChild?.(file) === false) return;

    const stats = await statEntry(io, file, symlinks);
    if (symlinks === 'skip' && stats.isSymbolicLink()) return;

    const entry = { path: file, stats, depth: parents.length };
    check();
    if (await visitor.enter?.(entry) === false) return;

    if (recursive && stats.isDirectory()) {
      const ancestors = descend(entry, parents);
      check();
      const items = await io.promises.readdir(file);

      // Split the parent's budget between siblings. No worker holds a slot
      // while waiting for a child to acquire one.
      const count = Math.min(items.length, budget);
      const pending = items.values();

      /** Claim siblings from the shared iterator and retain the first error across workers. */
      const worker = async () => {
        try {
          for (const item of pending) {
            check();
            await visit(path.join(file, item), ancestors, Math.floor(budget / count));
          }
        }
        catch (reason) {
          failure ??= normalizeError(reason);
        }
      };

      // Hold the first failure until all in-flight branches have settled.
      await Promise.all(Array.from({ length: count }, worker));
    }

    check();
    await visitor.leave?.(entry);
  }

  /** Let forced removal tolerate a disappearing entry while preserving cancellation. */
  const visit: typeof visitEntry = visitor.ignoreMissing
    ? (...args) => visitEntry(...args).catch((reason: unknown) => {
      signal?.throwIfAborted();
      ignoreMissing(reason);
    })
    : visitEntry;

  await visit(root, [], concurrency);
}

/** Process siblings serially with the same entry selection and cycle rules as async traversal. */
export function traverseSync(
  io: FileSystemAdapter,
  root: string,
  options: TreeOptions,
  visitor: Visitor<boolean | void>
) {
  const { signal, symlinks = 'preserve', recursive = true } = options;
  checkPolicy(symlinks);

  /** Visit a selected branch in order, skipping descendants when the entry hook returns false. */
  function visitEntry(file: string, parents: readonly BigIntStats[]) {
    signal?.throwIfAborted();
    if (parents.length && visitor.includeChild?.(file) === false) return;

    const stats = statEntrySync(io, file, symlinks);
    if (symlinks === 'skip' && stats.isSymbolicLink()) return;

    const entry = { path: file, stats, depth: parents.length };
    if (visitor.enter?.(entry) === false) return;

    if (recursive && stats.isDirectory()) {
      const ancestors = descend(entry, parents);
      for (const item of io.fs.readdirSync(file)) {
        visit(path.join(file, item), ancestors);
      }
    }

    signal?.throwIfAborted();
    visitor.leave?.(entry);
  }

  /** Handle a missing entry locally so forced removal still reaches its siblings. */
  const visit: typeof visitEntry = visitor.ignoreMissing
    ? (...args) => {
      try {
        visitEntry(...args);
      }
      catch (reason) {
        signal?.throwIfAborted();
        ignoreMissing(reason);
      }
    }
    : visitEntry;

  visit(root, []);
}
