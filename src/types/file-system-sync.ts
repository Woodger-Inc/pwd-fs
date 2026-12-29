import type { Dir, OpenDirOptions, Stats, StatsFs, TimeLike } from 'node:fs';
import type { Batch, BatchOptions, BatchPlanSync } from './batch';
import type { CopyOptions, CopyToOptions, MoveOptions } from './copy';
import type { AccessMode, Directory, FileSystemPaths, FindUpOptions, MkdirOptions } from './directory';
import type { DeduplicationOptions, DeduplicationPlanSync, DuplicateGroup, FindDuplicatesOptions } from './duplicates';
import type {
  JsonLinesAppendOptions,
  JsonLinesReadOptions,
  JsonLinesWriteOptions,
  JsonUpdateOptions,
  JsonWriteOptions,
  SyncDecoder,
  SyncJsonLineDecoder
} from './json';
import type { SyncLockOptions } from './lock';
import type { EqualsOptions, HashOptions, ReadOptions, ReadRangeOptions } from './read';
import type {
  DirectorySnapshot,
  Manifest,
  ScanOptions,
  SnapshotChange,
  SnapshotOptions,
  VerificationResult
} from './snapshot';
import type { SyncOptions, SyncPlanSync, SyncResult } from './sync';
import type { PortabilityIssue } from './portability';
import type {
  ChownOptions,
  GlobOptions,
  PermissionOptions,
  RemoveOptions,
  TraversalOptions,
  WalkEntry,
  WalkOptions
} from './traversal';
import type {
  AppendOptions,
  SyncUpdater,
  TouchOptions,
  UpdateOptions,
  WriteChunk,
  WriteOptions,
  WriteResult
} from './write';

/** An immutable directory context with blocking I/O. Failures throw synchronously. */
export interface FileSystemSync extends FileSystemPaths {
  /** Derive a new context without changing this one or creating any directories. */
  at(path: string): FileSystemSync;

  /**
   * Create a unique child of pwd. Use `using` to remove the directory and its contents on scope
   * exit.
   */
  tempDir(prefix?: string): TemporaryFileSystemSync;

  /** Create an exclusive child file. Use using to close and remove it on scope exit. */
  tempFile(prefix?: string): TemporaryFileSync;

  /** Visit descendants depth first, excluding the starting directory. Defaults to `pwd`. */
  walk(path?: string, options?: WalkOptions): IterableIterator<WalkEntry>;

  /** Collect matching paths relative to pwd using Node.js glob patterns. */
  glob(pattern: string | readonly string[], options?: GlobOptions): string[];

  /** Capture sorted descendants relative to the selected directory, preserving links. */
  snapshot(path?: string, options?: SnapshotOptions): DirectorySnapshot;

  /** Compare two captured listings immediately, without reading the filesystem. */
  diff(before: DirectorySnapshot, after: DirectorySnapshot): readonly SnapshotChange[];

  /** Generate a reproducible, JSON-compatible SHA-256 manifest. */
  manifest(path?: string, options?: ScanOptions): Manifest;

  /** Validate an expected manifest and report missing, unexpected and modified paths. */
  verify(expected: unknown, path?: string, options?: ScanOptions): VerificationResult;

  /** Preview changes to another directory without writing to disk. */
  planChanges(destination: Directory, options?: SyncOptions): SyncPlanSync;

  /** Copy changed entries into another directory. Pruning is opt-in. */
  syncTo(destination: Directory, options?: SyncOptions): SyncResult;

  /** Record and preview related changes. The callback must finish synchronously. */
  batch(build: (batch: Batch) => void | undefined, options?: BatchOptions): BatchPlanSync;

  /** Report portability issues in descendant names without modifying the tree. */
  checkPortability(path?: string, options?: ScanOptions): readonly PortabilityIssue[];

  /** Search from pwd through stopAt inclusively. Return an absolute path or undefined. */
  findUp(name: string, options?: FindUpOptions): string | undefined;

  /** Read capacity and other statistics for the filesystem containing path. Defaults to pwd. */
  statfs(path?: string): StatsFs;

  /** Create a hard link to an existing entry. Both paths resolve against pwd. */
  link(existingPath: string, newPath: string): void;

  /** Set the file length in bytes. The default length is zero. */
  truncate(path: string, length?: number): void;

  /** Set access and modification times using Dates or Unix seconds. */
  utimes(path: string, atime: TimeLike, mtime: TimeLike): void;

  /** Set timestamps on the entry itself, including a symbolic link. */
  lutimes(path: string, atime: TimeLike, mtime: TimeLike): void;

  /** Follow links and return false only for ENOENT. Other errors propagate. */
  exists(path: string): boolean;

  /**
   * Check one mode for the current process. Defaults to existence ('e'). A failed check raises an
   * error.
   */
  access(path: string, mode?: AccessMode): void;

  /** Return metadata for the target, following symbolic links. */
  stat(path: string): Stats;

  /** Follow links and return undefined only for ENOENT. */
  statIfExists(path: string): Stats | undefined;

  /** Return the target size in bytes, following symbolic links. */
  size(path: string): number;

  /** Sum the logical bytes of distinct regular files under a directory. Skip symbolic links. */
  directorySize(path?: string, options?: ScanOptions): number;

  /** Group byte-identical files by their paths relative to pwd. Skip symbolic links and aliases. */
  findDuplicates(path?: string, options?: FindDuplicatesOptions): readonly DuplicateGroup[];

  /** Preview hard-link replacements for compatible duplicates. Only apply() changes files. */
  planDeduplication(path: string, options: DeduplicationOptions): DeduplicationPlanSync;

  /** Compare device and inode after following links. Missing targets return false. */
  sameFile(left: string, right: string): boolean;

  /** Whether the target is a regular file. Missing targets return false. */
  isFile(path: string): boolean;

  /** Whether the target is a directory. Missing targets return false. */
  isDirectory(path: string): boolean;

  /** Return metadata for the entry itself, including a dangling link. */
  lstat(path: string): Stats;

  /** Inspect the entry itself. Only ENOENT returns undefined. */
  lstatIfExists(path: string): Stats | undefined;

  /** Recognize dangling symbolic links. Missing entries return false. */
  isSymlink(path: string): boolean;

  /** Read the entire file as text. The default encoding is UTF-8. */
  read(path: string, options?: BufferEncoding | ReadOptions): string;

  /** Yield text lines without LF or CRLF. Closing the iterator closes the file. */
  readLines(path: string, options?: BufferEncoding | ReadOptions): IterableIterator<string>;

  /** Read text or return undefined only when the path is missing. */
  readIfExists(path: string, options?: BufferEncoding | ReadOptions): string | undefined;

  /** Read the entire file as raw bytes. */
  readBuffer(path: string, options?: Omit<ReadOptions, 'encoding'>): Buffer;

  /** Read raw bytes or return undefined for ENOENT. */
  readBufferIfExists(path: string, options?: Omit<ReadOptions, 'encoding'>): Buffer | undefined;

  /** Read a byte range. Stop at EOF without padding the result. */
  readRange(path: string, options: ReadRangeOptions): Buffer;

  /** Hash a file in blocks. Pass an algorithm name or options. Defaults to SHA-256 in hex. */
  hash(path: string, options?: string | HashOptions): string;

  /** Compare file contents byte for byte. A missing file raises ENOENT. */
  equals(left: string, right: string, options?: EqualsOptions): boolean;

  /** Write text or bytes. Return 'unchanged' only when ifChanged skips an identical file. */
  write(path: string, data: WriteChunk, options?: WriteOptions): WriteResult;

  /** Append to an existing file or create it. */
  append(path: string, data: WriteChunk, options?: AppendOptions): WriteResult;

  /** Update both timestamps or create an empty file. Preserve existing contents. */
  touch(path: string, options?: TouchOptions): void;

  /** Make one lock attempt. A busy resource raises ERR_FS_LOCK_BUSY. */
  withLock<T>(
    path: string,
    action: (() => T) & (Extract<T, PromiseLike<unknown>> extends never ? unknown : never),
    options?: SyncLockOptions
  ): T;

  /** Transform existing text synchronously. A pending update raises ERR_FS_UPDATE_BUSY. */
  update(path: string, transform: SyncUpdater<string>, options?: UpdateOptions): WriteResult;

  /** Parse UTF-8 JSON. Narrow the result before use. Invalid JSON raises SyntaxError. */
  readJson(path: string): unknown;

  /** Parse JSON and return the synchronous decoder result. */
  readJson<T>(path: string, decode: SyncDecoder<T>): T;

  /** Return undefined if the file is missing. Invalid JSON still raises SyntaxError. */
  readJsonIfExists(path: string): unknown;

  /** Skip decoding a missing file. Propagate all decoder failures. */
  readJsonIfExists<T>(path: string, decode: SyncDecoder<T>): T | undefined;

  /** Serialize a value before opening the file and write the result as UTF-8. */
  writeJson(path: string, value: unknown, options?: JsonWriteOptions): WriteResult;

  /** Decode and transform existing JSON synchronously before serializing the result. */
  updateJson<T>(
    path: string,
    decode: SyncDecoder<T>,
    transform: SyncUpdater<T>,
    options?: JsonUpdateOptions
  ): WriteResult;

  /** Parse one JSON value per line. Errors include the path and one-based line number. */
  readJsonLines(path: string, options?: JsonLinesReadOptions): IterableIterator<unknown>;

  /** Pass each parsed record and its source location to a decoder. */
  readJsonLines<T>(
    path: string,
    decode: SyncJsonLineDecoder<T>,
    options?: JsonLinesReadOptions
  ): IterableIterator<T>;

  /** Write compact UTF-8 JSON records with a final LF after each value. */
  writeJsonLines(
    path: string,
    records: Iterable<unknown>,
    options?: JsonLinesWriteOptions
  ): WriteResult;

  /** Separate the first new record from any unterminated final line. */
  appendJsonLines(
    path: string,
    records: Iterable<unknown>,
    options?: JsonLinesAppendOptions
  ): WriteResult;

  /** Open a directory for incremental reading. The caller owns the handle. */
  opendir(path?: string, options?: OpenDirOptions): Dir;

  /** List immediate entry names in pwd or the specified directory. Defaults to UTF-8. */
  readdir(path?: string, options?: { encoding?: BufferEncoding }): string[];

  /** List immediate entry names as raw bytes. Pass `'.'` for the context directory. */
  readdir(path: string, options: { encoding: null }): Buffer[];

  /**
   * Create missing parents and the directory itself. Defaults to pwd. Existing directories keep
   * their mode.
   */
  mkdir(path?: string, options?: MkdirOptions): void;

  /** Copy into an existing directory using the source basename. Pass a path or another context. */
  copyInto(source: string, directory: Directory, options?: CopyOptions): void;

  /**
   * Copy to the exact destination. Set parents to create missing directories. Overlap raises
   * ERR_FS_PATH_OVERLAP.
   */
  copyTo(source: string, destination: string, options?: CopyToOptions): void;

  /** Move an entry across filesystems. Existing destinations require overwrite. */
  move(source: string, destination: string, options?: MoveOptions): void;

  /** Move an entry to an exact destination path using the filesystem rename operation. */
  rename(source: string, destination: string): void;

  /**
   * Delete a file, link or empty directory. Non-empty directories require recursive. Protect pwd
   * and its ancestors.
   */
  remove(path: string, options?: RemoveOptions): void;

  /** Delete all children but keep the starting directory. A link at the root raises ENOTDIR. */
  emptyDir(path: string, options?: TraversalOptions): void;

  /**
   * Set the numeric mode on one entry. Set `recursive` to apply the same mode to all selected
   * descendants.
   */
  chmod(path: string, mode: number, options?: PermissionOptions): void;

  /**
   * Set owner or group on one entry or a tree. On Windows only the named entry is checked for
   * existence.
   */
  chown(path: string, options?: ChownOptions): void;

  /** Set ownership on the entry itself. Windows only checks that the entry exists. */
  lchown(path: string, options?: Pick<ChownOptions, 'uid' | 'gid'>): void;

  /** Create a link at `path`. Resolve both `target` and `path` against `pwd`. */
  symlink(target: string, path: string): void;

  /** Read the stored target of a symbolic link as text. Defaults to UTF-8. */
  readlink(path: string, options?: { encoding?: BufferEncoding }): string;

  /**
   * Resolve an existing path to its canonical absolute path, following links. Defaults to UTF-8.
   */
  realpath(path: string, options?: { encoding?: BufferEncoding }): string;
}

/** A synchronous directory context that removes its own tree on disposal. */
export interface TemporaryFileSystemSync extends FileSystemSync, Disposable {}

/** A temporary file that owns its open descriptor until synchronous disposal. */
export interface TemporaryFileSync extends Disposable {
  /** Absolute path of the new file in the calling context. */
  readonly path: string;

  /** Write one chunk at the current position. */
  write(data: WriteChunk): void;
}
