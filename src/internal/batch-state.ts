/**
 * Read just the endpoints and parents a batch depends on. Only operations
 * that act on a tree need the descendants. Keep file digests instead of bytes.
 */

import path from 'node:path';
import type { FileSystemAdapter } from '../adapters/adapter';
import { hash, hashSync } from '../operations/content';
import type { BatchOptions } from '../types';
import type { Step } from './batch-steps';
import { contains, ignoreMissing, realpathWithMissing, realpathWithMissingSync } from './paths';
import { entryType, traverse, traverseSync } from './traversal';

export type Item =
  | { type: 'directory' | 'other' }
  | { type: 'file'; hash: string }
  | { type: 'symlink'; target: string };

export type Tree = Map<string, Item>;
export type Scope = Map<string, 'parent' | 'entry' | 'tree'>;

/** Insert parents first. A later subtree request also covers earlier individual children. */
export function scopeOf(pwd: string, steps: readonly Step[]): Scope {
  const scope: Scope = new Map();

  function add(file: string, kind: 'parent' | 'entry' | 'tree') {
    const previous = scope.get(file);
    if (!previous && !contains(file, pwd) && path.dirname(file) !== file) {
      add(path.dirname(file), 'parent');
    }
    if (!previous || previous === 'parent' || kind === 'tree') scope.set(file, kind);
  }

  for (const step of steps) {
    if ('source' in step) add(step.source, 'tree');
    add(step.path, step.type === 'mkdir' || 'bytes' in step ? 'entry' : 'tree');
  }
  return scope;
}

/** Never descend through a missing entry, a file or a link inside a preview. */
function* roots(pwd: string, scope: Scope, tree: Tree, options: BatchOptions) {
  const covered = new Set<string>();
  for (const [file, kind] of scope) {
    options.signal?.throwIfAborted();
    if (covered.has(path.dirname(file))) {
      covered.add(file);
      continue;
    }
    // Allow the context itself to be reached via an alias such as /tmp on macOS.
    const follow = kind === 'parent' && contains(file, pwd);
    const symlinks = follow ? 'follow' : 'preserve';
    yield { file, settings: { ...options, recursive: kind === 'tree', symlinks } as const };
    if (kind === 'tree' || tree.get(file)?.type !== 'directory') covered.add(file);
  }
}

/** Only a missing root is optional. Losing a child during a scan invalidates that scan. */
export async function captureBatch(
  io: FileSystemAdapter,
  pwd: string,
  scope: Scope,
  options: BatchOptions
) {
  options.signal?.throwIfAborted();
  const base = scope.size ? await realpathWithMissing(io, pwd) : pwd;
  const tree: Tree = new Map();
  for (const { file, settings } of roots(pwd, scope, tree, options)) {
    let found = false;
    try {
      await traverse(io, file, settings, {
        async enter(entry) {
          found = true;
          const type = entryType(entry.stats);
          if (type === 'file') tree.set(entry.path, { type, hash: await hash(io, entry.path, options) });
          else if (type === 'symlink') {
            tree.set(entry.path, { type, target: await io.promises.readlink(entry.path) });
          }
          else tree.set(entry.path, { type });
        }
      });
    }
    catch (error) {
      if (found) throw error;
      options.signal?.throwIfAborted();
      ignoreMissing(error);
    }
  }
  return { base, tree };
}

/** Capture the same identities without scheduling asynchronous work. */
export function captureBatchSync(
  io: FileSystemAdapter,
  pwd: string,
  scope: Scope,
  options: BatchOptions
) {
  options.signal?.throwIfAborted();
  const base = scope.size ? realpathWithMissingSync(io, pwd) : pwd;
  const tree: Tree = new Map();
  for (const { file, settings } of roots(pwd, scope, tree, options)) {
    let found = false;
    try {
      traverseSync(io, file, settings, {
        enter(entry) {
          found = true;
          const type = entryType(entry.stats);
          if (type === 'file') tree.set(entry.path, { type, hash: hashSync(io, entry.path, options) });
          else if (type === 'symlink') {
            tree.set(entry.path, { type, target: io.fs.readlinkSync(entry.path) });
          }
          else tree.set(entry.path, { type });
        }
      });
    }
    catch (error) {
      if (found) throw error;
      options.signal?.throwIfAborted();
      ignoreMissing(error);
    }
  }
  return { base, tree };
}
