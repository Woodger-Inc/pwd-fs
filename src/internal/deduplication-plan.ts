/** Select compatible files and keep the identities behind a read-only deduplication preview. */

import type { BigIntStats } from 'node:fs';
import path from 'node:path';
import { byteCount } from '../operations/directory-scan';
import type { DuplicateSelection } from '../operations/find-duplicates';
import type { DeduplicationChange, DeduplicationOptions, DuplicateGroup } from '../types';
import { stale } from './sync-plan';

interface MatchedFile {
  file: string;
  stats: BigIntStats;
  digest: string;
}

export interface DeduplicationFile extends MatchedFile {
  parent: string;
}

interface Step {
  change: DeduplicationChange;
  source: DeduplicationFile;
  destination: DeduplicationFile;
  links: bigint;
}

/** The duplicate scanner captures the traversal options. Retain the same signal for apply(). */
export function selectFiles(options: DeduplicationOptions) {
  if (options?.strategy !== 'hardlink') throw new TypeError('Expected strategy: hardlink');
  const files = new Map<string, MatchedFile>();
  const selection: DuplicateSelection = {
    /** Partition by device, owner, group and all mode bits before reading contents. */
    key(stats) {
      if (stats.nlink !== 1n) return undefined;
      return [stats.size, stats.dev, stats.uid, stats.gid, stats.mode].join(':');
    },
    matched(name, file, stats, digest) {
      files.set(name, { file, stats, digest });
    }
  };
  return { selection, files, signal: options.signal };
}

/** The first eligible name in each sorted group supplies every subsequent link. */
export function prepareDeduplication(
  groups: readonly DuplicateGroup[], files: Map<string, MatchedFile>, root: string, resolved: string
) {
  const steps: Step[] = [];
  const selected: DeduplicationFile[] = [];
  let bytes = 0n;
  function select(name: string) {
    const match = files.get(name)!;
    const parent = path.join(resolved, path.relative(root, path.dirname(match.file)));
    const entry = { ...match, parent };
    selected.push(entry);
    return entry;
  }
  for (const { paths, size } of groups) {
    const first = paths[0]!;
    const source = select(first);
    for (let index = 1; index < paths.length; index++) {
      const name = paths[index]!;
      const destination = select(name);
      const change = Object.freeze({ source: first, destination: name, size });
      steps.push({ change, source, destination, links: BigInt(index) });
      bytes += BigInt(size);
    }
  }
  const changes = Object.freeze(steps.map(step => step.change));
  const reclaimableBytes = byteCount(bytes);
  let used = false;
  function begin() {
    if (used) throw stale();
    used = true;
  }
  return { steps, selected, changes, reclaimableBytes, begin };
}

export type DeduplicationState = ReturnType<typeof prepareDeduplication>;

/** Link creation changes ctime and nlink on the source, including for earlier steps in a group. */
export function checkFile(expected: DeduplicationFile, current: BigIntStats, links: bigint) {
  const { stats } = expected;
  if (!current.isFile() || current.dev !== stats.dev || current.ino !== stats.ino
    || current.nlink !== links || current.mode !== stats.mode
    || current.uid !== stats.uid || current.gid !== stats.gid || current.size !== stats.size
    || current.mtimeNs !== stats.mtimeNs || current.birthtimeNs !== stats.birthtimeNs
    || (links === 1n && current.ctimeNs !== stats.ctimeNs)) throw stale();
}

/** Treat a vanished or redirected input as a stale preview. Keep genuine I/O errors intact. */
export function checkFailure(cause: unknown): never {
  if (cause instanceof Error && 'code' in cause
    && (cause.code === 'ENOENT' || cause.code === 'ENOTDIR' || cause.code === 'ELOOP')) throw stale();
  throw cause;
}

/** Completed renames remain visible when a later validation, publication or cleanup fails. */
export function incomplete(applied: DeduplicationChange[], cause: unknown): never {
  if (!applied.length) throw cause;
  throw Object.assign(new Error('Deduplication stopped after partial changes', { cause }), {
    code: 'ERR_FS_DEDUPLICATION_INCOMPLETE', applied: Object.freeze(applied)
  });
}
