/**
 * Narrow the search by logical size, then by SHA-256. Only a byte comparison
 * with a representative file can add a path to a duplicate group.
 */

import path from 'node:path';
import type { FileSystemAdapter } from '../adapters/adapter';
import { normalizeError } from '../internal/normalize-error';
import type { DuplicateGroup, FindDuplicatesOptions, TraversalOptions } from '../types';
import { equals, equalsSync, hash, hashSync } from './content';
import { byteCount, scanFiles, scanFilesSync } from './directory-scan';

interface Candidate {
  file: string;
  size: bigint;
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
function search(pwd: string, minSize = 0) {
  if (!Number.isSafeInteger(minSize) || minSize < 0) {
    throw new RangeError('minSize must be a non-negative safe integer');
  }
  const sizes = index<bigint>();
  const digests = index<string>();

  // Scanning a parent can put a sibling's "../" path before a local alias.
  function prefer(file: string, previous: string) {
    return path.relative(pwd, file) < path.relative(pwd, previous);
  }

  function record(file: string, size: bigint) {
    if (size >= minSize) sizes.add(size, { file, size });
  }

  function hashed(item: Candidate, digest: string) {
    digests.add(item.size.toString() + ':' + digest, item);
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
function result(pwd: string, groups: Group[]): readonly DuplicateGroup[] {
  return groups.filter(group => group.length > 1).map(group => ({
    size: byteCount(group[0].size),
    paths: group.map(item => path.relative(pwd, item.file)).sort()
  })).sort((a, b) => {
    const left = a.paths[0]!;
    const right = b.paths[0]!;
    return left < right ? -1 : left > right ? 1 : 0;
  });
}

/** Hash in parallel even when all files have the same size. Verify each bucket independently. */
export async function findDuplicates(
  io: FileSystemAdapter, pwd: string, root: string, options: FindDuplicatesOptions = {}
) {
  const scan = search(pwd, options.minSize);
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
  return result(pwd, matches);
}

/** Perform the same size, hash and byte checks serially. */
export function findDuplicatesSync(
  io: FileSystemAdapter, pwd: string, root: string, options: FindDuplicatesOptions = {}
) {
  const scan = search(pwd, options.minSize);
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
  return result(pwd, matches);
}
