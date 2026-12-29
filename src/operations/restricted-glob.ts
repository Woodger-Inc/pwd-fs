/**
 * Native glob can descend through a literal link before returning its first
 * match. In restricted contexts resolve the literal prefix, then use the
 * checked walk for wildcards. Only the prefix may follow directory links.
 */

import type { BigIntStats } from 'node:fs';
import path from 'node:path';
import type { FileSystemAdapter } from '../adapters/adapter';
import { exclusions } from '../internal/exclude';
import { hasRootPrefix, ifPresentSync, ignoreMissing, resolvePath } from '../internal/paths';
import { entryType } from '../internal/traversal';
import type { EntryType, GlobOptions, WalkEntry } from '../types';
import { walk, walkSync } from './walk';

type Patterns = string | readonly string[];

/** Validate all starting directories before yielding any result, including for empty queries. */
function searches(io: FileSystemAdapter, pwd: string, patterns: Patterns, options: GlobOptions) {
  const list = typeof patterns === 'string' ? [patterns] : patterns;
  const seen = list.length > 1 ? new Set<string>() : undefined;
  const excluded = exclusions(pwd, options.exclude);
  const root = io.boundary!.root;
  return list.map(pattern => {
    const value = path.sep === '\\' ? pattern.replaceAll('\\', '/') : pattern;
    const offset = hasRootPrefix(root, value.replaceAll('/', path.sep)) ? root.length : 0;
    const magic = value.slice(offset).search(/[*?[{]|[+@!]\(/);
    const split = magic < 0 ? value.length : value.lastIndexOf('/', offset + magic) + 1;
    const base = resolvePath(io, pwd, value.slice(0, split));
    const mask = value.slice(split).replace(/\/+$/, '');
    const directoryOnly = value.endsWith('/');
    const maxDepth = mask.includes('**') ? Infinity : mask.split('/').length;
    const settings = {
      ...(Number.isFinite(maxDepth) && { maxDepth }),
      ...(options.signal && { signal: options.signal }),
      filter: (entry: WalkEntry) => !excluded(entry.absolutePath)
    };

    function match(file: string, type: EntryType) {
      options.signal?.throwIfAborted();
      if ((options.type && type !== options.type) || (directoryOnly && type !== 'directory')) return;
      if (seen?.has(file) || (mask && !path.matchesGlob(path.relative(base, file), mask))) return;
      seen?.add(file);
      return path.relative(pwd, file) || '.';
    }

    function start(stats: BigIntStats | undefined) {
      options.signal?.throwIfAborted();
      if (!stats || !value || excluded(base) || (mask && !stats.isDirectory())) return;
      return { first: match(base, entryType(stats)), descend: Boolean(mask) };
    }
    return { base, mask, settings, start, match };
  });
}

export async function* restrictedGlob(
  io: FileSystemAdapter, pwd: string, patterns: Patterns, options: GlobOptions
) {
  for (const { base, mask, settings, start, match } of searches(io, pwd, patterns, options)) {
    options.signal?.throwIfAborted();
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
  options.signal?.throwIfAborted();
}

export function restrictedGlobSync(
  io: FileSystemAdapter, pwd: string, patterns: Patterns, options: GlobOptions
) {
  const matches: string[] = [];
  for (const { base, mask, settings, start, match } of searches(io, pwd, patterns, options)) {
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
