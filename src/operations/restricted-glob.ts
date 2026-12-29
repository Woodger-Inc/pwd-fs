/**
 * Native glob can descend through a literal link before returning its first
 * match. In restricted contexts resolve the literal prefix, then use the
 * checked walk for wildcards. Only the prefix may follow directory links.
 */

import type { BigIntStats } from 'node:fs';
import path from 'node:path';
import type { FileSystemAdapter } from '../adapters/adapter';
import { exclusions } from '../internal/exclude';
import { hasRootPrefix, ifPresentSync, ignoreMissing, insideRoot } from '../internal/paths';
import { entryType } from '../internal/traversal';
import type { EntryType, GlobOptions, WalkEntry } from '../types';
import { walk, walkSync } from './walk';

/** Validate all starting directories before yielding any result, including for empty queries. */
export function restrictedSearches(
  root: string, pwd: string, patterns: string | readonly string[], { type: wanted, exclude, signal }: GlobOptions
) {
  const list = typeof patterns === 'string' ? [patterns] : patterns;
  const seen = list.length > 1 ? new Set<string>() : undefined;
  const excluded = exclusions(pwd, exclude);
  return list.map(pattern => {
    const value = path.sep === '\\' ? pattern.replaceAll('\\', '/') : pattern;
    const offset = hasRootPrefix(root, value.replaceAll('/', path.sep)) ? root.length : 0;
    const magic = value.slice(offset).search(/[*?[{]|[+@!]\(/);
    const split = magic < 0 ? value.length : value.lastIndexOf('/', offset + magic) + 1;
    const base = insideRoot(root, path.resolve(pwd, value.slice(0, split)));
    const mask = value.slice(split).replace(/\/+$/, '');
    const directoryOnly = value.endsWith('/');
    const maxDepth = mask.includes('**') ? Infinity : mask.split('/').length;
    const settings = {
      ...(Number.isFinite(maxDepth) && { maxDepth }),
      ...(signal && { signal }),
      filter: (entry: WalkEntry) => !excluded(entry.absolutePath)
    };

    function match(file: string, type: EntryType) {
      signal?.throwIfAborted();
      if ((wanted && type !== wanted) || (directoryOnly && type !== 'directory')) return;
      if (seen?.has(file) || (mask && !path.matchesGlob(path.relative(base, file), mask))) return;
      seen?.add(file);
      return path.relative(pwd, file) || '.';
    }

    function start(stats: BigIntStats | undefined) {
      signal?.throwIfAborted();
      if (!stats || !value || (mask && !stats.isDirectory())) return;
      // A literal prefix can itself be excluded. The search origin has no name relative to pwd.
      if (path.relative(pwd, base) && excluded(base)) return;
      return { first: match(base, entryType(stats)), descend: Boolean(mask) };
    }
    return { base, mask, settings, start, match };
  });
}

type Searches = ReturnType<typeof restrictedSearches>;

export async function* restrictedGlob(
  io: FileSystemAdapter, pwd: string, searches: Searches, signal?: AbortSignal
) {
  for (const { base, mask, settings, start, match } of searches) {
    signal?.throwIfAborted();
    const stat = mask ? io.promises.stat : io.promises.lstat;
    const stats = await stat(base, { bigint: true }).catch(ignoreMissing);
    const query = start(stats);
    if (query?.first) yield query.first;
    if (!query?.descend) continue;
    for await (const entry of walk(io, pwd, base, settings, stats)) {
      const result = match(entry.absolutePath, entry.type);
      if (result) yield result;
    }
  }
  signal?.throwIfAborted();
}

export function restrictedGlobSync(io: FileSystemAdapter, pwd: string, searches: Searches) {
  const matches: string[] = [];
  for (const { base, mask, settings, start, match } of searches) {
    const stat = mask ? io.fs.statSync : io.fs.lstatSync;
    const stats = ifPresentSync(() => stat(base, { bigint: true }));
    const query = start(stats);
    if (query?.first) matches.push(query.first);
    if (!query?.descend) continue;
    for (const entry of walkSync(io, pwd, base, settings, stats)) {
      const result = match(entry.absolutePath, entry.type);
      if (result) matches.push(result);
    }
  }
  return matches;
}
