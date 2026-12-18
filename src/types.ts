import type { Stats } from 'node:fs';

export type AccessMode = 'e' | 'r' | 'w' | 'x';
export type SymlinkPolicy = 'preserve' | 'follow' | 'skip';

export interface TraversalOptions {
  signal?: AbortSignal;
  /** Maximum number of active branches across the entire async operation. */
  concurrency?: number;
}

export interface PermissionOptions extends TraversalOptions {
  recursive?: boolean;
  symlinks?: 'skip' | 'follow';
}

export interface ChownOptions extends PermissionOptions {
  uid?: number;
  gid?: number;
}

export interface CopyOptions extends TraversalOptions {
  overwrite?: boolean;
  umask?: number;
  symlinks?: SymlinkPolicy;
  /** Both arguments are absolute paths, including the final entry name. */
  filter?: (source: string, destination: string) => boolean;
}

export interface MkdirOptions {
  umask?: number;
}

export interface ReadOptions {
  encoding?: BufferEncoding;
  flag?: string;
  signal?: AbortSignal;
}

export interface JsonWriteOptions {
  spaces?: number;
  atomic?: boolean;
  mode?: number;
  signal?: AbortSignal;
}

export interface WriteOptions {
  atomic?: boolean;
  mode?: number;
  encoding?: BufferEncoding;
  flag?: string;
  signal?: AbortSignal;
}

export interface WalkOptions {
  signal?: AbortSignal;
  symlinks?: SymlinkPolicy;
  maxDepth?: number;
}

export interface WalkEntry {
  readonly path: string;
  readonly name: string;
  readonly depth: number;
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
}

export interface FileSystemPaths {
  readonly pwd: string;
  resolve(path: string): string;
}

export type Directory = string | FileSystemPaths;

export interface FileSystem extends FileSystemPaths {
  readonly sync: FileSystemSync;
  at(path: string): FileSystem;
  walk(path?: string, options?: WalkOptions): AsyncIterableIterator<WalkEntry>;
  exists(path: string): Promise<boolean>;
  access(path: string, mode?: AccessMode): Promise<void>;
  stat(path: string): Promise<Stats>;
  lstat(path: string): Promise<Stats>;
  read(path: string, options?: BufferEncoding | ReadOptions): Promise<string>;
  readBuffer(path: string, options?: Omit<ReadOptions, 'encoding'>): Promise<Buffer>;
  write(path: string, data: string | Uint8Array, options?: WriteOptions): Promise<void>;
  readJson(path: string): Promise<unknown>;
  writeJson(path: string, value: unknown, options?: JsonWriteOptions): Promise<void>;
  readdir(path?: string, options?: { encoding?: BufferEncoding }): Promise<string[]>;
  readdir(path: string, options: { encoding: null }): Promise<Buffer[]>;
  mkdir(path?: string, options?: MkdirOptions): Promise<void>;
  copyInto(source: string, directory: Directory, options?: CopyOptions): Promise<void>;
  copyTo(source: string, destination: string, options?: CopyOptions): Promise<void>;
  rename(source: string, destination: string): Promise<void>;
  remove(path: string, options?: TraversalOptions): Promise<void>;
  emptyDir(path: string, options?: TraversalOptions): Promise<void>;
  chmod(path: string, mode: number, options?: PermissionOptions): Promise<void>;
  chown(path: string, options?: ChownOptions): Promise<void>;
  symlink(target: string, path: string): Promise<void>;
  readlink(path: string, options?: { encoding?: BufferEncoding }): Promise<string>;
  realpath(path: string, options?: { encoding?: BufferEncoding }): Promise<string>;
}

export interface FileSystemSync extends FileSystemPaths {
  at(path: string): FileSystemSync;
  walk(path?: string, options?: WalkOptions): IterableIterator<WalkEntry>;
  exists(path: string): boolean;
  access(path: string, mode?: AccessMode): void;
  stat(path: string): Stats;
  lstat(path: string): Stats;
  read(path: string, options?: BufferEncoding | ReadOptions): string;
  readBuffer(path: string, options?: Omit<ReadOptions, 'encoding'>): Buffer;
  write(path: string, data: string | Uint8Array, options?: WriteOptions): void;
  readJson(path: string): unknown;
  writeJson(path: string, value: unknown, options?: JsonWriteOptions): void;
  readdir(path?: string, options?: { encoding?: BufferEncoding }): string[];
  readdir(path: string, options: { encoding: null }): Buffer[];
  mkdir(path?: string, options?: MkdirOptions): void;
  copyInto(source: string, directory: Directory, options?: CopyOptions): void;
  copyTo(source: string, destination: string, options?: CopyOptions): void;
  rename(source: string, destination: string): void;
  remove(path: string, options?: TraversalOptions): void;
  emptyDir(path: string, options?: TraversalOptions): void;
  chmod(path: string, mode: number, options?: PermissionOptions): void;
  chown(path: string, options?: ChownOptions): void;
  symlink(target: string, path: string): void;
  readlink(path: string, options?: { encoding?: BufferEncoding }): string;
  realpath(path: string, options?: { encoding?: BufferEncoding }): string;
}
