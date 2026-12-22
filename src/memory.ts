import path from 'node:path';
import { createMemoryAdapter } from './adapters/memory';
import { createContext } from './file-system';
import { isChunk } from './internal/write-source';
import type { FileSystem, MemoryFiles } from './types';

/**
 * Create a private, empty volume at the platform root and optionally populate it.
 * Paths are resolved on this volume even when absolute. Parent directories are
 * created automatically for initial files. Use null to create an empty directory.
 * @example
 * const files = createMemoryFs({ 'src/index.ts': 'export {}', dist: null });
 * await files.copyInto('src/index.ts', files.at('dist'));
 */
export function createMemoryFs(initial: MemoryFiles = {}): FileSystem {
  if (!initial || typeof initial !== 'object' || Array.isArray(initial)) {
    throw new TypeError('Expected a map of initial paths to file contents or null');
  }
  const root = path.resolve(path.sep);
  const files = createContext(createMemoryAdapter(root), root);
  for (const [file, data] of Object.entries(initial)) {
    if (data === null) files.sync.mkdir(file);
    else {
      if (!isChunk(data)) throw new TypeError('Expected text, bytes or null for ' + file);
      files.sync.write(file, data, { parents: true, flag: 'wx' });
    }
  }
  return files;
}
