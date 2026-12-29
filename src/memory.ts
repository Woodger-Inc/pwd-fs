import path from 'node:path';
import { createMemoryAdapter } from './adapters/memory';
import { restrict, restrictedMode } from './adapters/restricted';
import { createContext } from './file-system';
import { isChunk } from './internal/write-source';
import type { FileSystem, MemoryFiles, MemoryFileSystemOptions } from './types';

/**
 * Create a private volume and optionally populate its initial directory.
 * Paths are resolved on this volume even when absolute. Parent directories are
 * created automatically for initial files. Use null to create an empty directory.
 * @example
 * const files = createMemoryFs({ 'src/index.ts': 'export {}', dist: null });
 * await files.copyInto('src/index.ts', files.at('dist'));
 */
export function createMemoryFs(
  initial: MemoryFiles = {},
  options: MemoryFileSystemOptions = {}
): FileSystem {
  if (!initial || typeof initial !== 'object' || Array.isArray(initial)) {
    throw new TypeError('Expected a map of initial paths to file contents or null');
  }
  const base = path.resolve(path.sep);
  const pwd = path.resolve(base, options.root ?? '.');
  const restricted = restrictedMode(options);
  const io = createMemoryAdapter(base);
  if (pwd !== base) io.fs.mkdirSync(pwd, { recursive: true });
  const files = createContext(restricted ? restrict(io, pwd) : io, pwd);
  for (const [file, data] of Object.entries(initial)) {
    if (data === null) files.sync.mkdir(file);
    else {
      if (!isChunk(data)) throw new TypeError('Expected text, bytes or null for ' + file);
      files.sync.write(file, data, { parents: true, flag: 'wx' });
    }
  }
  return files;
}
