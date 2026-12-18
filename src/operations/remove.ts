import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { traverse, traverseSync, type Entry } from '../internal/traversal';
import type { TraversalOptions } from '../types';

function keepRoot(entry: Entry, empty: boolean) {
  if (!empty || entry.depth !== 0) return false;
  if (!entry.stats.isDirectory()) {
    throw Object.assign(new Error('Expected a directory: ' + entry.path), {
      code: 'ENOTDIR', path: entry.path
    });
  }
  return true;
}

export async function remove(file: string, options: TraversalOptions = {}, empty = false) {
  await traverse(file, { ...options, symlinks: 'preserve', recursive: true }, {
    async leave(entry) {
      if (keepRoot(entry, empty)) return;
      if (entry.stats.isDirectory()) await fsp.rmdir(entry.path);
      else await fsp.unlink(entry.path);
    }
  });
}

export function removeSync(file: string, options: TraversalOptions = {}, empty = false) {
  traverseSync(file, { ...options, symlinks: 'preserve', recursive: true }, {
    leave(entry) {
      if (keepRoot(entry, empty)) return;
      if (entry.stats.isDirectory()) fs.rmdirSync(entry.path);
      else fs.unlinkSync(entry.path);
    }
  });
}
