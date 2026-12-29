/**
 * Search one name at a time from pwd up to an inclusive ancestor. Keep the
 * search lexical and inspect links themselves, including dangling links.
 */

import path from 'node:path';
import type { FileSystemAdapter } from '../adapters/adapter';
import { contains, ifPresentSync, ignoreMissing, resolvePath } from '../internal/paths';
import { entryType } from '../internal/traversal';
import type { FindUpOptions } from '../types';

/** Validate the search before the first lookup, even if pwd already contains a match. */
function* candidates(io: FileSystemAdapter, pwd: string, name: string, { stopAt, signal }: FindUpOptions) {
  signal?.throwIfAborted();
  if (!name || name === '.' || name === '..' || path.win32.basename(name) !== name) {
    throw new TypeError('Expected one entry name without path components');
  }
  const stop = stopAt === undefined ? io.boundary?.root ?? path.parse(pwd).root : resolvePath(io, pwd, stopAt);
  if (!contains(stop, pwd)) throw new RangeError('stopAt must be pwd or an ancestor of pwd');

  for (let dir = pwd; ; dir = path.dirname(dir)) {
    signal?.throwIfAborted();
    yield path.join(dir, name);
    if (path.relative(dir, stop) === '') return;
  }
}

/** Return the nearest matching absolute path. Only ENOENT advances past a failed lookup. */
export async function findUp(
  io: FileSystemAdapter,
  pwd: string,
  name: string,
  options: FindUpOptions = {}
) {
  for (const file of candidates(io, pwd, name, options)) {
    const stats = await io.promises.lstat(file, { bigint: true }).catch(ignoreMissing);
    options.signal?.throwIfAborted();
    if (stats && (!options.type || options.type === entryType(stats))) return file;
  }
  return undefined;
}

/** Apply the same search boundary and type filter on the calling thread. */
export function findUpSync(
  io: FileSystemAdapter,
  pwd: string,
  name: string,
  options: FindUpOptions = {}
) {
  for (const file of candidates(io, pwd, name, options)) {
    const stats = ifPresentSync(() => io.fs.lstatSync(file, { bigint: true }));
    if (stats && (!options.type || options.type === entryType(stats))) return file;
  }
  return undefined;
}
