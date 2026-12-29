import type { Dir, OpenDirOptions, ReadStream, Stats, StatsFs, TimeLike, WriteStream } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import type { Batch, BatchOptions, BatchPlan } from './batch';
import type { CopyOptions, CopyToOptions, MoveOptions } from './copy';
import type { AccessMode, Directory, FileSystemPaths, FindUpOptions, MkdirOptions } from './directory';
import type { DeduplicationOptions, DeduplicationPlan, DuplicateGroup, FindDuplicatesOptions } from './duplicates';
import type { FileSystemSync } from './file-system-sync';
import type {
  Decoder,
  JsonLineDecoder,
  JsonLinesAppendOptions,
  JsonLinesReadOptions,
  JsonLinesWriteOptions,
  JsonUpdateOptions,
  JsonWriteOptions
} from './json';
import type { LockOptions } from './lock';
import type {
  EqualsOptions,
  HashOptions,
  OpenBlobOptions,
  ReadOptions,
  ReadRangeOptions,
  ReadStreamOptions,
  TailOptions
} from './read';
import type {
  DirectorySnapshot,
  Manifest,
  ScanOptions,
  SnapshotChange,
  SnapshotOptions,
  VerificationResult
} from './snapshot';
import type { SyncOptions, SyncPlan, SyncResult } from './sync';
import type { ChangeWatcher, WatchChangesOptions, WatchEvent, WatchOptions } from './watch';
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
  TouchOptions,
  UpdateOptions,
  Updater,
  WriteData,
  WriteOptions,
  WriteResult,
  WriteStreamOptions
} from './write';

/** An immutable directory context with asynchronous I/O and a synchronous view. */
export interface FileSystem extends FileSystemPaths {
  /** Synchronous view of this working directory. */
  readonly sync: FileSystemSync;

  /** Derive a new context without changing this one or creating any directories. */
  at(path: string): FileSystem;

  /**
   * Create a unique child of pwd. Use `await using` to remove the directory and its contents on
   * scope exit.
   */
  tempDir(prefix?: string): Promise<TemporaryFileSystem>;

  /** Create an exclusive child file. Use await using to close and remove it on scope exit. */
  tempFile(prefix?: string): Promise<TemporaryFile>;

  /** Visit descendants depth first, excluding the starting directory. Defaults to `pwd`. */
  walk(path?: string, options?: WalkOptions): AsyncIterableIterator<WalkEntry>;

  /** Yield matching paths relative to pwd using Node.js glob patterns. */
  glob(pattern: string | readonly string[], options?: GlobOptions): AsyncIterableIterator<string>;

  /** Capture sorted descendants relative to the selected directory, preserving links. */
  snapshot(path?: string, options?: SnapshotOptions): Promise<DirectorySnapshot>;

  /** Compare two captured listings immediately, without reading the filesystem. */
  diff(before: DirectorySnapshot, after: DirectorySnapshot): readonly SnapshotChange[];

  /** Generate a reproducible, JSON-compatible SHA-256 manifest. */
  manifest(path?: string, options?: ScanOptions): Promise<Manifest>;

  /** Validate an expected manifest and report missing, unexpected and modified paths. */
  verify(expected: unknown, path?: string, options?: ScanOptions): Promise<VerificationResult>;

  /** Preview changes to another directory without writing to disk. */
  planChanges(destination: Directory, options?: SyncOptions): Promise<SyncPlan>;

  /** Copy changed entries into another directory. Pruning is opt-in. */
  syncTo(destination: Directory, options?: SyncOptions): Promise<SyncResult>;

  /** Record related changes and preview them without writing to the volume. */
  batch(build: (batch: Batch) => void | PromiseLike<void>, options?: BatchOptions): Promise<BatchPlan>;

  /** Observe changes to a file or directory. Stop on iterator return or cancellation. */
  watch(path?: string, options?: WatchOptions): AsyncIterableIterator<WatchEvent>;

  /** Yield batches of changes to directory entries, relative to pwd. */
  watchChanges(path?: string, options?: WatchChangesOptions): ChangeWatcher;

  /** Report portability issues in descendant names without modifying the tree. */
  checkPortability(path?: string, options?: ScanOptions): Promise<readonly PortabilityIssue[]>;

  /** Search from pwd through stopAt inclusively. Return an absolute path or undefined. */
  findUp(name: string, options?: FindUpOptions): Promise<string | undefined>;

  /** Read capacity and other statistics for the filesystem containing path. Defaults to pwd. */
  statfs(path?: string): Promise<StatsFs>;

  /** Create a hard link to an existing entry. Both paths resolve against pwd. */
  link(existingPath: string, newPath: string): Promise<void>;

  /** Set the file length in bytes. The default length is zero. */
  truncate(path: string, length?: number): Promise<void>;

  /** Set access and modification times using Dates or Unix seconds. */
  utimes(path: string, atime: TimeLike, mtime: TimeLike): Promise<void>;

  /** Set timestamps on the entry itself, including a symbolic link. */
  lutimes(path: string, atime: TimeLike, mtime: TimeLike): Promise<void>;

  /** Follow links and return false only for ENOENT. Other errors propagate. */
  exists(path: string): Promise<boolean>;

  /**
   * Check one mode for the current process. Defaults to existence ('e'). A failed check raises an
   * error.
   */
  access(path: string, mode?: AccessMode): Promise<void>;

  /** Return metadata for the target, following symbolic links. */
  stat(path: string): Promise<Stats>;

  /** Follow links and return undefined only for ENOENT. */
  statIfExists(path: string): Promise<Stats | undefined>;

  /** Return the target size in bytes, following symbolic links. */
  size(path: string): Promise<number>;

  /** Sum the logical bytes of distinct regular files under a directory. Skip symbolic links. */
  directorySize(path?: string, options?: ScanOptions): Promise<number>;

  /** Group byte-identical files by their paths relative to pwd. Skip symbolic links and aliases. */
  findDuplicates(path?: string, options?: FindDuplicatesOptions): Promise<readonly DuplicateGroup[]>;

  /** Preview hard-link replacements for compatible duplicates. Only apply() changes files. */
  planDeduplication(path: string, options: DeduplicationOptions): Promise<DeduplicationPlan>;

  /** Compare device and inode after following links. Missing targets return false. */
  sameFile(left: string, right: string): Promise<boolean>;

  /** Whether the target is a regular file. Missing targets return false. */
  isFile(path: string): Promise<boolean>;

  /** Whether the target is a directory. Missing targets return false. */
  isDirectory(path: string): Promise<boolean>;

  /** Return metadata for the entry itself, including a dangling link. */
  lstat(path: string): Promise<Stats>;

  /** Inspect the entry itself. Only ENOENT returns undefined. */
  lstatIfExists(path: string): Promise<Stats | undefined>;

  /** Recognize dangling symbolic links. Missing entries return false. */
  isSymlink(path: string): Promise<boolean>;

  /**
   * Open a native file handle. Defaults to read-only. Close it explicitly or use await using.
   * Memory volumes reject with ENOTSUP.
   */
  open(path: string, flags?: string | number, mode?: number): Promise<FileHandle>;

  /** Read the entire file as text. The default encoding is UTF-8. */
  read(path: string, options?: BufferEncoding | ReadOptions): Promise<string>;

  /** Yield text lines without LF or CRLF. Closing the iterator closes the file. */
  readLines(path: string, options?: BufferEncoding | ReadOptions): AsyncIterableIterator<string>;

  /** Read recent UTF-8 lines. Follow the name across truncation and rotation on request. */
  tail(path: string, options?: TailOptions): AsyncIterableIterator<string>;

  /** Read text or return undefined only when the path is missing. */
  readIfExists(path: string, options?: BufferEncoding | ReadOptions): Promise<string | undefined>;

  /** Read the entire file as raw bytes. */
  readBuffer(path: string, options?: Omit<ReadOptions, 'encoding'>): Promise<Buffer>;

  /** Read raw bytes or return undefined for ENOENT. */
  readBufferIfExists(path: string, options?: Omit<ReadOptions, 'encoding'>): Promise<Buffer | undefined>;

  /** Read a byte range. Stop at EOF without padding the result. */
  readRange(path: string, options: ReadRangeOptions): Promise<Buffer>;

  /** Return a native file stream immediately. Open and read errors surface on the stream. */
  createReadStream(path: string, options?: BufferEncoding | ReadStreamOptions): ReadStream;

  /** Return a native write stream immediately. Direct writes may leave partial output. */
  createWriteStream(path: string, options?: BufferEncoding | WriteStreamOptions): WriteStream;

  /**
   * Keep a disk file available and unchanged until reading its Blob finishes.
   * Memory volumes return a snapshot of the current bytes.
   */
  openBlob(path: string, options?: OpenBlobOptions): Promise<Blob>;

  /** Hash a file in blocks. Pass an algorithm name or options. Defaults to SHA-256 in hex. */
  hash(path: string, options?: string | HashOptions): Promise<string>;

  /** Compare file contents byte for byte. A missing file raises ENOENT. */
  equals(left: string, right: string, options?: EqualsOptions): Promise<boolean>;

  /** Write text, bytes or successive chunks without inserting separators. */
  write(path: string, data: WriteData, options?: WriteOptions): Promise<WriteResult>;

  /** Append to an existing file or create it. */
  append(path: string, data: WriteData, options?: AppendOptions): Promise<WriteResult>;

  /** Update both timestamps or create an empty file. Preserve existing contents. */
  touch(path: string, options?: TouchOptions): Promise<void>;

  /** Hold a sibling lock directory until the callback settles, then return its result. */
  withLock<T>(path: string, action: () => T, options?: LockOptions): Promise<Awaited<T>>;

  /** Transform an existing text file. Async updates of the same resolved path run in order. */
  update(path: string, transform: Updater<string>, options?: UpdateOptions): Promise<WriteResult>;

  /** Parse UTF-8 JSON. Narrow the result before use. Invalid JSON raises SyntaxError. */
  readJson(path: string): Promise<unknown>;

  /** Parse JSON and return the awaited decoder result. */
  readJson<T>(path: string, decode: Decoder<T>): Promise<Awaited<T>>;

  /** Return undefined if the file is missing. Invalid JSON still raises SyntaxError. */
  readJsonIfExists(path: string): Promise<unknown>;

  /** Skip decoding a missing file. Propagate all decoder failures. */
  readJsonIfExists<T>(path: string, decode: Decoder<T>): Promise<Awaited<T> | undefined>;

  /** Serialize a value before opening the file and write the result as UTF-8. */
  writeJson(path: string, value: unknown, options?: JsonWriteOptions): Promise<WriteResult>;

  /** Decode existing JSON and await the transformation before serializing its result. */
  updateJson<T>(
    path: string,
    decode: Decoder<T>,
    transform: Updater<Awaited<T>>,
    options?: JsonUpdateOptions
  ): Promise<WriteResult>;

  /** Parse one JSON value per line. Errors include the path and one-based line number. */
  readJsonLines(path: string, options?: JsonLinesReadOptions): AsyncIterableIterator<unknown>;

  /** Pass each parsed record and its source location to a decoder. */
  readJsonLines<T>(
    path: string,
    decode: JsonLineDecoder<T>,
    options?: JsonLinesReadOptions
  ): AsyncIterableIterator<Awaited<T>>;

  /** Parse the selected suffix and optionally follow completed records at the same path. */
  tailJsonLines(path: string, options?: TailOptions): AsyncIterableIterator<unknown>;

  /** Number records from one within each selected file segment and await the decoder. */
  tailJsonLines<T>(
    path: string,
    decode: JsonLineDecoder<T>,
    options?: TailOptions
  ): AsyncIterableIterator<Awaited<T>>;

  /** Write compact UTF-8 JSON records with a final LF after each value. */
  writeJsonLines(
    path: string,
    records: Iterable<unknown> | AsyncIterable<unknown>,
    options?: JsonLinesWriteOptions
  ): Promise<WriteResult>;

  /** Separate the first new record from any unterminated final line. */
  appendJsonLines(
    path: string,
    records: Iterable<unknown> | AsyncIterable<unknown>,
    options?: JsonLinesAppendOptions
  ): Promise<WriteResult>;

  /** Open a directory for incremental reading. The caller owns the handle. */
  opendir(path?: string, options?: OpenDirOptions): Promise<Dir>;

  /** List immediate entry names in pwd or the specified directory. Defaults to UTF-8. */
  readdir(path?: string, options?: { encoding?: BufferEncoding }): Promise<string[]>;

  /** List immediate entry names as raw bytes. Pass `'.'` for the context directory. */
  readdir(path: string, options: { encoding: null }): Promise<Buffer[]>;

  /**
   * Create missing parents and the directory itself. Defaults to pwd. Existing directories keep
   * their mode.
   */
  mkdir(path?: string, options?: MkdirOptions): Promise<void>;

  /** Copy into an existing directory using the source basename. Pass a path or another context. */
  copyInto(source: string, directory: Directory, options?: CopyOptions): Promise<void>;

  /**
   * Copy to the exact destination. Set parents to create missing directories. Overlap raises
   * ERR_FS_PATH_OVERLAP.
   */
  copyTo(source: string, destination: string, options?: CopyToOptions): Promise<void>;

  /** Move an entry across filesystems. Existing destinations require overwrite. */
  move(source: string, destination: string, options?: MoveOptions): Promise<void>;

  /** Move an entry to an exact destination path using the filesystem rename operation. */
  rename(source: string, destination: string): Promise<void>;

  /**
   * Delete a file, link or empty directory. Non-empty directories require recursive. Protect pwd
   * and its ancestors.
   */
  remove(path: string, options?: RemoveOptions): Promise<void>;

  /** Delete all children but keep the starting directory. A link at the root raises ENOTDIR. */
  emptyDir(path: string, options?: TraversalOptions): Promise<void>;

  /**
   * Set the numeric mode on one entry. Set `recursive` to apply the same mode to all selected
   * descendants.
   */
  chmod(path: string, mode: number, options?: PermissionOptions): Promise<void>;

  /**
   * Set owner or group on one entry or a tree. On Windows only the named entry is checked for
   * existence.
   */
  chown(path: string, options?: ChownOptions): Promise<void>;

  /** Set ownership on the entry itself. Windows only checks that the entry exists. */
  lchown(path: string, options?: Pick<ChownOptions, 'uid' | 'gid'>): Promise<void>;

  /** Create a link at `path`. Resolve both `target` and `path` against `pwd`. */
  symlink(target: string, path: string): Promise<void>;

  /** Read the stored target of a symbolic link as text. Defaults to UTF-8. */
  readlink(path: string, options?: { encoding?: BufferEncoding }): Promise<string>;

  /**
   * Resolve an existing path to its canonical absolute path, following links. Defaults to UTF-8.
   */
  realpath(path: string, options?: { encoding?: BufferEncoding }): Promise<string>;
}

/** A directory context that removes its own tree on asynchronous disposal. */
export interface TemporaryFileSystem extends FileSystem, AsyncDisposable {}

/** A temporary file that owns its open descriptor until asynchronous disposal. */
export interface TemporaryFile extends AsyncDisposable {
  /** Absolute path of the new file in the calling context. */
  readonly path: string;

  /** Write at the current position. Await each write before starting the next one. */
  write(data: WriteData): Promise<void>;
}
