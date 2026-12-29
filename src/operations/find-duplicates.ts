/**
 * Narrow the search by logical size, then by SHA-256. Only a byte comparison
 * with a representative file can add a path to a duplicate group.
 */

import type { BigIntStats } from 'node:fs';
import path from 'node:path';
import type { FileSystemAdapter } from '../adapters/adapter';
import { normalizeError } from '../internal/normalize-error';
import type { DuplicateGroup, FindDuplicatesOptions, TraversalOptions } from '../types';
import { equals, equalsSync, hash, hashSync } from './content';
import { byteCount, scanFiles, scanFilesSync } from './directory-scan';

interface Candidate {
  file: string;
  size: bigint;
  key: bigint | string;
  snapshot?: { stats: BigIntStats; digest: string };
}

/** A planner can partition candidates before hashing and retain the digest for revalidation. */
export interface DuplicateSelection {
  key(stats: BigIntStats): string | undefined;
  matched(name: string, file: string, stats: BigIntStats, digest: string): void;
}

type Group = [Candidate, ...Candidate[]];

/** Release the index and its singletons before opening files in the next phase. */
function index<K>() {
  const groups = new Map<K, Group>();

  function add(key: K, item: Candidate) {
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }

  function repeated() {
    const matches = Array.from(groups.values()).filter(group => group.length > 1);
    groups.clear();
    return matches;
  }

  return { add, repeated };
}

/** Filter during traversal so small files never enter the size index. */
function search(pwd: string, minSize = 0, selection?: DuplicateSelection) {
  if (!Number.isSafeInteger(minSize) || minSize < 0) {
    throw new RangeError('minSize must be a non-negative safe integer');
  }
  const sizes = index<Candidate['key']>();
  const digests = index<string>();

  // Scanning a parent can put a sibling's "../" path before a local alias.
  function prefer(file: string, previous: string) {
    return path.relative(pwd, file) < path.relative(pwd, previous);
  }

  function record(file: string, stats: BigIntStats) {
    const { size } = stats;
    if (size < minSize) return;
    const key = selection ? selection.key(stats) : size;
    if (key === undefined) return;
    const item: Candidate = { file, size, key };
    if (selection) item.snapshot = { stats, digest: '' };
    sizes.add(key, item);
  }

  function hashed(item: Candidate, digest: string) {
    if (item.snapshot) item.snapshot.digest = digest;
    digests.add(item.key.toString() + ':' + digest, item);
  }

  return { prefer, record, candidates: () => sizes.repeated().flat(), hashed, buckets: digests.repeated };
}

/** Independent files or buckets share one limit. Drain active reads on failure. */
async function run<T>(
  items: T[],
  { concurrency = 8, signal }: TraversalOptions,
  task: (item: T, check: () => void) => Promise<void>
) {
  const pending = items.values();
  let failure: Error | undefined;

  function check() {
    if (failure) throw failure;
    signal?.throwIfAborted();
  }

  async function worker() {
    try {
      for (const item of pending) {
        check();
        await task(item, check);
      }
    }
    catch (reason) {
      failure ??= normalizeError(reason);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  check();
}

/** Sort the returned paths, independent of traversal and worker completion order. */
function result(pwd: string, groups: Group[], selection?: DuplicateSelection): readonly DuplicateGroup[] {
  function relative(item: Candidate) {
    const name = path.relative(pwd, item.file);
    if (item.snapshot) selection?.matched(name, item.file, item.snapshot.stats, item.snapshot.digest);
    return name;
  }
  return groups.filter(group => group.length > 1).map(group => ({
    size: byteCount(group[0].size),
    paths: group.map(relative).sort()
  })).sort((a, b) => {
    const left = a.paths[0]!;
    const right = b.paths[0]!;
    return left < right ? -1 : left > right ? 1 : 0;
  });
}

/** Hash in parallel even when all files have the same size. Verify each bucket independently. */
export async function findDuplicates(
  io: FileSystemAdapter, pwd: string, root: string, options: FindDuplicatesOptions = {},
  selection?: DuplicateSelection
) {
  const scan = search(pwd, options.minSize, selection);
  const controls = await scanFiles(io, root, options, scan);
  await run(scan.candidates(), controls, async item => {
    scan.hashed(item, await hash(io, item.file, controls));
  });

  const matches: Group[] = [];
  await run(scan.buckets(), controls, async (bucket, check) => {
    const groups: Group[] = [];
    for (const item of bucket) {
      let match: Group | undefined;
      for (const group of groups) {
        check();
        if (await equals(io, group[0].file, item.file, controls)) {
          match = group;
          break;
        }
      }
      if (match) match.push(item);
      else groups.push([item]);
    }
    for (const group of groups) matches.push(group);
  });
  return result(pwd, matches, selection);
}

/** Perform the same size, hash and byte checks serially. */
export function findDuplicatesSync(
  io: FileSystemAdapter, pwd: string, root: string, options: FindDuplicatesOptions = {},
  selection?: DuplicateSelection
) {
  const scan = search(pwd, options.minSize, selection);
  const controls = scanFilesSync(io, root, options, scan);
  for (const item of scan.candidates()) scan.hashed(item, hashSync(io, item.file, controls));

  const matches: Group[] = [];
  for (const bucket of scan.buckets()) {
    const groups: Group[] = [];
    for (const item of bucket) {
      const match = groups.find(group => equalsSync(io, group[0].file, item.file, controls));
      if (match) match.push(item);
      else groups.push([item]);
    }
    for (const group of groups) matches.push(group);
  }
  return result(pwd, matches, selection);
}
