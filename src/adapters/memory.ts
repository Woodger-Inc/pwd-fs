/**
 * Adapt one private memfs volume to the operations used by pwd-fs.
 * No path or descriptor is ever opened on the host filesystem.
 */

import { createReadStream, createWriteStream, type GlobOptionsWithFileTypes } from 'node:fs';
import path from 'node:path';
import { memfs, type IFs } from 'memfs';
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

/** memfs accepts individual buffers and strings. Consume streaming sources one chunk at a time. */
function handleOpener(fs: IFs): AsyncApi['open'] {
  return async (file, flags, mode) => {
    const handle = await fs.promises.open(file, flags, mode);
    const close = () => handle.close();
    return {
      close,
      [Symbol.asyncDispose]: close,
      chmod: mode => handle.chmod(mode),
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
    | 'mkdirSync' | 'statfsSync' | 'realpathSync' | 'readFileSync'>;
  type Async = Omit<AsyncApi, 'mkdtempDisposable' | 'open' | 'writeFile'
    | 'mkdir' | 'statfs' | 'realpath' | 'readFile'>;
  type Methods<T> = Record<keyof T, (...args: never[]) => unknown>;
  const sync = fs satisfies Methods<Sync> as unknown as Sync;
  const promises = fs.promises satisfies Methods<Async> as unknown as Async;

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
      statfs: async file => statfsSync(file),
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
