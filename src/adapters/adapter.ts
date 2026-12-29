/**
 * The I/O boundary for a directory context. Operations own path policy,
 * traversal and error handling. Each adapter instance represents one volume.
 */

import type fs from 'node:fs';
import type fsp from 'node:fs/promises';
import { resolvePath } from '../internal/paths';
import type { NativeWriteOptions } from '../internal/write-options';
import type { FileSystem, FileSystemPaths, WriteData } from '../types';

type SyncMethods =
  | 'accessSync' | 'chmodSync' | 'chownSync' | 'closeSync' | 'copyFileSync'
  | 'fchmodSync' | 'fsyncSync' | 'fstatSync' | 'lchownSync' | 'linkSync' | 'lstatSync' | 'lutimesSync'
  | 'mkdtempDisposableSync' | 'opendirSync'
  | 'openAsBlob' | 'openSync' | 'readdirSync' | 'readFileSync' | 'readlinkSync'
  | 'readSync' | 'rmSync'
  | 'statSync' | 'symlinkSync' | 'truncateSync' | 'unlinkSync'
  | 'utimesSync' | 'watch' | 'writeFileSync';

type AsyncMethods =
  | 'access' | 'chmod' | 'chown' | 'copyFile' | 'lchown' | 'link' | 'lstat' | 'lutimes'
  | 'mkdtempDisposable' | 'opendir' | 'readdir' | 'readFile' | 'readlink'
  | 'rm' | 'stat' | 'symlink'
  | 'truncate' | 'unlink' | 'utimes';

/** Internal handles never expose a descriptor outside their own volume. */
export interface AdapterHandle extends Pick<fsp.FileHandle,
  'chmod' | 'close' | 'createReadStream' | 'read' | 'stat' | 'sync' | typeof Symbol.asyncDispose
> {
  writeFile(data: WriteData, options?: Pick<NativeWriteOptions, 'encoding' | 'signal'>): Promise<void>;
}

interface DirectoryOptions {
  recursive?: boolean;
  mode?: number;
}

type ReadStreamOptions = Exclude<Parameters<typeof fs.createReadStream>[1], string | undefined>;
type WriteStreamOptions = Exclude<Parameters<typeof fs.createWriteStream>[1], string | undefined>;
type Patterns = string | readonly string[];
type PathOptions = { encoding?: BufferEncoding | undefined };

export interface FileSystemAdapter {
  /** Restricted views retain the original adapter's volume identity. */
  readonly boundary?: { readonly root: string; readonly volume: FileSystemAdapter };
  readonly fs: Pick<typeof fs, SyncMethods> & {
    createReadStream(file: string, options: ReadStreamOptions): fs.ReadStream;
    createWriteStream(file: string, options: WriteStreamOptions): fs.WriteStream;
    globSync(pattern: Patterns, options: fs.GlobOptionsWithFileTypes): fs.Dirent[];
    mkdirSync(dir: string, options?: DirectoryOptions): string | undefined;
    realpathSync(file: string, options?: PathOptions): string;
    renameSync(source: string, dest: string): void;
    rmdirSync(dir: string): void;
    statfsSync(file: string): fs.StatsFs;
  };
  readonly promises: Pick<typeof fsp, AsyncMethods> & {
    glob(pattern: Patterns, options: fs.GlobOptionsWithFileTypes): AsyncIterable<fs.Dirent>;
    mkdir(dir: string, options?: DirectoryOptions): Promise<string | undefined>;
    open(file: string, flags: string | number, mode?: number): Promise<AdapterHandle>;
    realpath(file: string, options?: PathOptions): Promise<string>;
    rename(source: string, dest: string): Promise<void>;
    rmdir(dir: string): Promise<void>;
    statfs(file: string): Promise<fs.StatsFs>;
    writeFile(file: string, data: WriteData, options: NativeWriteOptions): Promise<void>;
  };

  /** Omit on volatile storage. Directory synchronization also covers newly created parents. */
  readonly durability?: 'file' | 'file-and-directory';

  /** Only implementations with OS descriptors may hand native handles to callers. */
  readonly openNative?: FileSystem['open'];
}

// A context's resolver is shared by its disposable view and by structural
// copies. Keep volume identity private without retaining discarded contexts.
const volumes = new WeakMap<FileSystemPaths['resolve'], FileSystemAdapter>();

/** Capture one volume and one absolute working directory for this context. */
export function bindResolver(io: FileSystemAdapter, pwd: string) {
  const resolve = (file: string) => resolvePath(io, pwd, file);
  volumes.set(resolve, io.boundary?.volume ?? io);
  return resolve;
}

/** Never reinterpret a foreign context's pwd as a path on the calling volume. */
export function destinationPath(io: FileSystemAdapter, destination: string | FileSystemPaths) {
  if (typeof destination === 'string') return destination;
  const volume = volumes.get(destination.resolve);
  if (volume && volume !== (io.boundary?.volume ?? io)) {
    throw Object.assign(new Error('Destination belongs to another filesystem'), {
      code: 'EXDEV', dest: destination.pwd
    });
  }
  return destination.pwd;
}
