import fs, { type Stats } from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { exclusions } from '../internal/exclude';
import { checkPolicy, descend, entryType, type Entry } from '../internal/traversal';
import type { WalkEntry, WalkOptions } from '../types';

function settings({ signal, symlinks = 'preserve', maxDepth }: WalkOptions) {
  checkPolicy(symlinks);
  if (maxDepth !== undefined && (!Number.isSafeInteger(maxDepth) || maxDepth < 0)) {
    throw new RangeError('maxDepth must be a non-negative integer');
  }
  return { symlinks, signal, maxDepth: maxDepth ?? Infinity };
}

function describe(pwd: string, { path: file, depth, stats }: Entry): WalkEntry {
  const type = entryType(stats);
  return {
    path: path.relative(pwd, file),
    absolutePath: file,
    type,
    name: path.basename(file),
    depth,
    isDirectory: () => type === 'directory',
    isFile: () => type === 'file',
    isSymbolicLink: () => type === 'symlink'
  };
}

function ancestorsOfChildren(entry: Entry, parents: readonly Stats[]) {
  if (entry.stats.isDirectory()) return descend(entry, parents);
  if (entry.depth === 0) {
    throw Object.assign(new Error('Expected a directory: ' + entry.path), {
      code: 'ENOTDIR', path: entry.path
    });
  }
  return undefined;
}

export async function* walk(pwd: string, root: string, options: WalkOptions = {}): AsyncGenerator<WalkEntry> {
  const { signal, maxDepth, symlinks } = settings(options);
  const excluded = exclusions(root, options.exclude);

  async function* visit(file: string, parents: readonly Stats[]): AsyncGenerator<WalkEntry> {
    signal?.throwIfAborted();
    if (parents.length && excluded(file)) return;
    const stats = symlinks === 'follow' ? await fsp.stat(file) : await fsp.lstat(file);
    signal?.throwIfAborted();
    if (symlinks === 'skip' && stats.isSymbolicLink()) return;
    const entry = { path: file, depth: parents.length, stats };
    const child = entry.depth > 0 ? describe(pwd, entry) : undefined;
    if (child && options.filter?.(child) === false) return;
    signal?.throwIfAborted();
    const ancestors = ancestorsOfChildren(entry, parents);
    if (child) yield child;
    signal?.throwIfAborted();
    if (ancestors && entry.depth < maxDepth) {
      for (const name of await fsp.readdir(file)) {
        yield* visit(path.join(file, name), ancestors);
      }
    }
  }

  yield* visit(root, []);
}

export function* walkSync(pwd: string, root: string, options: WalkOptions = {}): Generator<WalkEntry> {
  const { signal, maxDepth, symlinks } = settings(options);
  const excluded = exclusions(root, options.exclude);

  function* visit(file: string, parents: readonly Stats[]): Generator<WalkEntry> {
    signal?.throwIfAborted();
    if (parents.length && excluded(file)) return;
    const stats = symlinks === 'follow' ? fs.statSync(file) : fs.lstatSync(file);
    if (symlinks === 'skip' && stats.isSymbolicLink()) return;
    const entry = { path: file, depth: parents.length, stats };
    const child = entry.depth > 0 ? describe(pwd, entry) : undefined;
    if (child && options.filter?.(child) === false) return;
    signal?.throwIfAborted();
    const ancestors = ancestorsOfChildren(entry, parents);
    if (child) yield child;
    signal?.throwIfAborted();
    if (ancestors && entry.depth < maxDepth) {
      for (const name of fs.readdirSync(file)) {
        yield* visit(path.join(file, name), ancestors);
      }
    }
  }

  yield* visit(root, []);
}
