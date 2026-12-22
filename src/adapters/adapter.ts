/**
 * The I/O boundary for a directory context. Operations own path policy,
 * traversal and error handling. Each adapter instance represents one volume.
 */

import type fs from 'node:fs';
import type fsp from 'node:fs/promises';
import type { NativeWriteOptions } from '../internal/write-options';
import type { FileSystem, FileSystemPaths, WriteData } from '../types';

type SyncMethods =
  | 'accessSync' | 'chmodSync' | 'chownSync' | 'closeSync' | 'copyFileSync'
  | 'createReadStream' | 'createWriteStream' | 'fchmodSync' | 'fstatSync'
  | 'globSync' | 'linkSync' | 'lstatSync' | 'mkdirSync' | 'mkdtempDisposableSync'
  | 'openAsBlob' | 'openSync' | 'readdirSync' | 'readFileSync' | 'readlinkSync'
  | 'readSync' | 'realpathSync' | 'renameSync' | 'rmdirSync' | 'rmSync'
  | 'statfsSync' | 'statSync' | 'symlinkSync' | 'truncateSync' | 'unlinkSync'
  | 'utimesSync' | 'watch' | 'writeFileSync';

type AsyncMethods =
  | 'access' | 'chmod' | 'chown' | 'copyFile' | 'glob' | 'link' | 'lstat'
  | 'mkdir' | 'mkdtempDisposable' | 'readdir' | 'readFile' | 'readlink'
  | 'realpath' | 'rename' | 'rm' | 'rmdir' | 'stat' | 'statfs' | 'symlink'
  | 'truncate' | 'unlink' | 'utimes';

/** Internal handles never expose a descriptor outside their own volume. */
export interface AdapterHandle extends Pick<fsp.FileHandle,
  'chmod' | 'close' | 'createReadStream' | 'read' | 'stat' | typeof Symbol.asyncDispose
> {
  writeFile(data: WriteData, options?: Pick<NativeWriteOptions, 'encoding' | 'signal'>): Promise<void>;
}

export interface FileSystemAdapter {
  readonly fs: Pick<typeof fs, SyncMethods>;
  readonly promises: Pick<typeof fsp, AsyncMethods> & {
    open(file: string, flags: string | number, mode?: number): Promise<AdapterHandle>;
    writeFile(file: string, data: WriteData, options: NativeWriteOptions): Promise<void>;
  };

  /** Only implementations with OS descriptors may hand native handles to callers. */
  readonly openNative?: FileSystem['open'];
}

// A context's resolver is shared by its disposable view and by structural
// copies. Keep volume identity private without retaining discarded contexts.
const volumes = new WeakMap<FileSystemPaths['resolve'], FileSystemAdapter>();

/** Capture one volume and one absolute working directory for this context. */
export function bindResolver(io: FileSystemAdapter, resolve: FileSystemPaths['resolve']) {
  volumes.set(resolve, io);
  return resolve;
}

/** Never reinterpret a foreign context's pwd as a path on the calling volume. */
export function destinationPath(io: FileSystemAdapter, destination: string | FileSystemPaths) {
  if (typeof destination === 'string') return destination;
  const volume = volumes.get(destination.resolve);
  if (volume && volume !== io) {
    throw Object.assign(new Error('Destination belongs to another filesystem'), {
      code: 'EXDEV', dest: destination.pwd
    });
  }
  return destination.pwd;
}
