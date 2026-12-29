/**
 * Adapt one private memfs volume to the operations used by pwd-fs.
 * No path or descriptor is ever opened on the host filesystem.
 */

import { createReadStream, createWriteStream, type GlobOptionsWithFileTypes } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { IFs } from 'memfs';
import { ifPresentSync } from '../internal/paths';
import { unsupportedDurability } from '../internal/write-options';
import { isChunk } from '../internal/write-source';
import type { ReadOptions } from '../types';
import type { AdapterHandle, FileSystemAdapter } from './adapter';

type SyncApi = FileSystemAdapter['fs'];
type AsyncApi = FileSystemAdapter['promises'];

/** memfs glob interprets its starting directory using POSIX path rules on all platforms. */
function globSettings(options: GlobOptionsWithFileTypes) {
  const { cwd } = options;
  if (process.platform !== 'win32' || typeof cwd !== 'string') return options;
  return { ...options, cwd: '/' + cwd.slice(path.parse(cwd).root.length).replaceAll('\\', '/') };
}

/** memfs merges options literally, so an explicit undefined would mask its defaults. */
function readSettings(options?: BufferEncoding | ReadOptions) {
  if (typeof options === 'string') return options;
  return { ...options, flag: options?.flag ?? 'r' };
}

/** memfs returns the last directory it created. Explicit masks need the first. */
function directoryCreator(fs: IFs): SyncApi['mkdirSync'] {
  return (dir, options) => {
    let first = dir;
    if (options?.recursive && options.mode !== undefined) {
      while (!fs.existsSync(path.dirname(first)) && path.dirname(first) !== first) {
        first = path.dirname(first);
      }
    }
    const created = fs.mkdirSync(dir, options);
    return created === undefined ? undefined : first;
  };
}

/** Only temporary directories allocated by this volume are eligible for disposal. */
function temporaryDirectory(fs: IFs, prefix: string) {
  const path = fs.mkdtempSync(prefix).toString();
  const remove = () => fs.rmSync(path, { recursive: true, force: true });
  return { path, remove, [Symbol.dispose]: remove };
}

/** memfs can retain a stale child count after rename replaces an existing file. */
function removeDirectory(fs: IFs, dir: string) {
  try {
    fs.rmdirSync(dir);
  }
  catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOTEMPTY')) throw error;
    // This volume is private. Keep the emptiness check and removal in one synchronous turn.
    if (!fs.lstatSync(dir).isDirectory() || fs.readdirSync(dir).length) throw error;
    fs.rmdirSync(dir, { recursive: true });
  }
}

/** memfs rename follows a source symlink. Move the link's own inode instead. */
function renameEntry(fs: IFs, source: string, dest: string) {
  const entry = fs.lstatSync(source);
  if (!entry.isSymbolicLink()) return fs.renameSync(source, dest);
  const existing = ifPresentSync(() => fs.lstatSync(dest));
  if (existing?.ino === entry.ino) return;
  if (existing?.isDirectory()) {
    throw Object.assign(new Error('Cannot replace a directory with a link'), {
      code: 'EISDIR', path: source, dest
    });
  }
  if (existing) {
    using stage = temporaryDirectory(fs, path.join(path.dirname(dest), '.pwd-fs-link-'));
    const backup = path.join(stage.path, 'entry');
    fs.linkSync(dest, backup);
    fs.unlinkSync(dest);
    try {
      fs.linkSync(source, dest);
    }
    catch (cause) {
      fs.linkSync(backup, dest);
      throw cause;
    }
  }
  else fs.linkSync(source, dest);
  fs.unlinkSync(source);
}

/** memfs accepts individual buffers and strings. Consume streaming sources one chunk at a time. */
function handleOpener(fs: IFs): AsyncApi['open'] {
  return async (file, flags, mode) => {
    const handle = await fs.promises.open(file, flags, mode);
    const close = () => handle.close();
    return {
      close,
      [Symbol.asyncDispose]: close,
      chmod: mode => handle.chmod(mode),
      sync: () => Promise.reject(unsupportedDurability(file)),
      createReadStream: handle.createReadStream.bind(handle) as AdapterHandle['createReadStream'],
      read: handle.read.bind(handle) as AdapterHandle['read'],
      stat: handle.stat.bind(handle) as AdapterHandle['stat'],
      async writeFile(data, options) {
        const { encoding, signal } = options ?? {};
        signal?.throwIfAborted();
        const chunks = isChunk(data) ? [data] : data;
        for await (const chunk of chunks) {
          signal?.throwIfAborted();
          await handle.writeFile(typeof chunk === 'string' ? Buffer.from(chunk, encoding) : chunk);
        }
        signal?.throwIfAborted();
      }
    };
  };
}

/** Keep the differences in native overloads and memfs declarations at the adapter boundary. */
export function createMemoryAdapter(root: string): FileSystemAdapter {
  // Keep the factory synchronous without loading memfs for disk-only callers.
  const { memfs } = createRequire(__filename)('memfs') as typeof import('memfs');
  const { fs } = memfs();
  const mkdirSync = directoryCreator(fs);
  const open = handleOpener(fs);
  // memfs accounts for storage in whole blocks and omits the Node.js fragment size.
  const statfsSync: SyncApi['statfsSync'] = file => {
    const stats = fs.statfsSync(file);
    return { ...stats, frsize: stats.bsize };
  };
  const realpathSync: SyncApi['realpathSync'] = (file, { encoding = 'utf8' } = {}) => {
    const resolved = path.resolve(root, fs.realpathSync(file).toString());
    return encoding === 'utf8' ? resolved : Buffer.from(resolved).toString(encoding);
  };

  // Check the available method names even where memfs uses broader result types.
  type Sync = Omit<SyncApi, 'mkdtempDisposableSync' | 'createReadStream' | 'createWriteStream'
    | 'mkdirSync' | 'statfsSync' | 'realpathSync' | 'readFileSync' | 'renameSync' | 'rmdirSync'>;
  type Async = Omit<AsyncApi, 'mkdtempDisposable' | 'open' | 'writeFile'
    | 'mkdir' | 'statfs' | 'realpath' | 'readFile' | 'rename' | 'rmdir'>;
  type Methods<T> = Record<keyof T, (...args: never[]) => unknown>;
  const sync = fs satisfies Methods<Sync> as unknown as Sync;
  const promises = fs.promises satisfies Methods<Async> as unknown as Async;

  // memfs rm drops the temporary name after exclusive publication but leaves nlink too high.
  const rmSync: SyncApi['rmSync'] = (file, options) => {
    if (!options?.recursive && ifPresentSync(() => sync.lstatSync(file))?.isFile()) {
      return sync.unlinkSync(file);
    }
    sync.rmSync(file, options);
  };

  const readFileSync = ((file: string, options?: BufferEncoding | ReadOptions) => {
    return fs.readFileSync(file, readSettings(options));
  }) as SyncApi['readFileSync'];
  const readFile = (async (file: string, options?: ReadOptions) => {
    const signal = options?.signal;
    signal?.throwIfAborted();
    const data = await fs.promises.readFile(file, readSettings(options));
    signal?.throwIfAborted();
    return data;
  }) as AsyncApi['readFile'];

  return {
    fs: {
      ...sync,
      globSync: (pattern, options) => sync.globSync(pattern, globSettings(options)),
      mkdirSync,
      readFileSync,
      realpathSync,
      renameSync: (source, dest) => renameEntry(fs, source, dest),
      rmdirSync: dir => removeDirectory(fs, dir),
      rmSync,
      statfsSync,
      writeFileSync(file, data, options) {
        if (typeof options === 'string') return sync.writeFileSync(file, data, options);
        const { flag = 'w', mode = 0o666, encoding = 'utf8' } = options ?? {};
        sync.writeFileSync(file, data, { flag, mode, encoding });
      },
      mkdtempDisposableSync: prefix => temporaryDirectory(fs, prefix),
      // Node handles cancellation and backpressure. All descriptor operations go to memfs.
      createReadStream: (file, options) => createReadStream(file, { ...options, fs }),
      createWriteStream: (file, options) => createWriteStream(file, { ...options, fs })
    },
    promises: {
      ...promises,
      glob: (pattern, options) => promises.glob(pattern, globSettings(options)),
      open,
      readFile,
      realpath: async (file, options) => realpathSync(file, options),
      rename: async (source, dest) => renameEntry(fs, source, dest),
      rmdir: async dir => removeDirectory(fs, dir),
      rm: async (file, options) => rmSync(file, options),
      statfs: async file => statfsSync(file),
      // An explicit undefined confuses the memfs callback overload.
      truncate: (file, length = 0) => promises.truncate(file, length),
      mkdir: async (dir, options) => mkdirSync(dir, options),
      async mkdtempDisposable(prefix) {
        const dir = temporaryDirectory(fs, prefix.toString());
        const remove = async () => dir.remove();
        return { path: dir.path, remove, [Symbol.asyncDispose]: remove };
      },
      async writeFile(file, data, options) {
        const { flag = 'w', mode, signal } = options;
        signal?.throwIfAborted();
        await using handle = await open(file, flag, mode);
        await handle.writeFile(data, options);
      }
    }
  };
}
