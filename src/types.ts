/**
 * Defines the public contracts shared by both directory interfaces. Option types
 * describe supported inputs and results. Factories and operation modules enforce
 * the runtime defaults, validation and platform-specific behavior.
 */

import type { ReadStream, Stats } from 'node:fs';

/** Check for existence (`e`), read (`r`), write (`w`) or execute (`x`) access. */
export type AccessMode = 'e' | 'r' | 'w' | 'x';

/** Report or copy a link itself, follow its target, or skip the entry. */
export type SymlinkPolicy = 'preserve' | 'follow' | 'skip';

/** Shared controls for recursive copies, removal and permission changes. */
export interface TraversalOptions {
  /** Request cancellation between operations. Finished changes remain on disk. */
  signal?: AbortSignal;

  /** Maximum active branches across an async operation. Defaults to 8. Ignored by sync methods. */
  concurrency?: number;
}

/** Options for removing an entry. Links are never followed. */
export interface RemoveOptions extends TraversalOptions {
  /** Delete directory contents before the directory itself. Defaults to false. */
  recursive?: boolean;

  /** Ignore ENOENT for missing entries. Defaults to false. */
  force?: boolean;
}

/** Controls how chmod and chown handle directories and links. */
export interface PermissionOptions extends TraversalOptions {
  /** Process descendants before their parents. Defaults to false. */
  recursive?: boolean;

  /** Defaults to skip for recursive changes and follow for a single path. */
  symlinks?: 'skip' | 'follow';
}

/** Ownership fields omitted by the caller keep their value on each entry. */
export interface ChownOptions extends PermissionOptions {
  /** Numeric user ID. Omit to keep the owner of each entry. */
  uid?: number;

  /** Numeric group ID. Omit to keep the group of each entry. */
  gid?: number;
}

/** Options shared by copyInto and copyTo for files, links and directory trees. */
export interface CopyOptions extends TraversalOptions {
  /**
   * Skip matches before filtering or following links. Match descendants relative to the source
   * and the source by basename.
   */
  exclude?: readonly string[];

  /**
   * Remove an existing destination before copying. Defaults to false. Directories are never
   * merged.
   */
  overwrite?: boolean;

  /** On POSIX, mask the source rwx bits. Omit to let the OS apply the process umask. */
  umask?: number;

  /** Defaults to 'preserve'. Following a cycle raises ELOOP. */
  symlinks?: SymlinkPolicy;

  /**
   * Receives absolute source and final destination paths. Return false synchronously to skip a
   * subtree.
   */
  filter?: (source: string, destination: string) => boolean;
}

/** Options for copying to an exact destination. */
export interface CopyToOptions extends CopyOptions {
  /** Create missing destination parents using the process umask. Defaults to false. */
  parents?: boolean;
}

/** Creation settings for all missing directories in a path. */
export interface MkdirOptions {
  /**
   * On POSIX, override the process umask for new directories only. Omit for native creation
   * permissions.
   */
  umask?: number;
}

/** Options for reading text. `readBuffer` accepts only `flag` and `signal`. */
export interface ReadOptions {
  /** Text encoding for the result. Defaults to 'utf8'. */
  encoding?: BufferEncoding;

  /** File open flag. Defaults to 'r'. */
  flag?: string;

  /**
   * Request cancellation. Synchronous reads check before opening the file.
   * Both line iterators also check between blocks and lines.
   */
  signal?: AbortSignal;
}

/** Options for a read-only Node.js file stream. Offsets are measured in bytes. */
export interface ReadStreamOptions {
  /** First byte to read, counting from zero. Defaults to the beginning of the file. */
  start?: number;

  /** Last byte to read, inclusive. Omit to read through the end of the file. */
  end?: number;

  /** Decode chunks as text. Omit to receive Buffer chunks. */
  encoding?: BufferEncoding;

  /** Positive buffer threshold in bytes. Defaults to 64 KiB. */
  highWaterMark?: number;

  /** Destroy the stream with an AbortError when cancelled. */
  signal?: AbortSignal;
}

/** Options for opening a file-backed Blob. */
export interface OpenBlobOptions {
  /** MIME type for the Blob. Defaults to an empty string. */
  type?: string;

  /** Cancel opening the Blob. Subsequent reads are independent of this signal. */
  signal?: AbortSignal;
}

/** Hash the raw file bytes and encode the resulting digest as text. */
export interface HashOptions {
  /** Algorithm accepted by Node.js createHash. Defaults to 'sha256'. */
  algorithm?: string;

  /** Output encoding of the digest. Defaults to 'hex'. */
  encoding?: 'hex' | 'base64' | 'base64url';

  /** Request cancellation before opening the file or between reads. */
  signal?: AbortSignal;
}

/** Compare the contents of two files. */
export interface EqualsOptions {
  /** Request cancellation before opening files or between reads. */
  signal?: AbortSignal;
}

/** Validate or transform a parsed JSON value. Asynchronous reads also await the result. */
export type Decoder<T> = (value: unknown) => T;

/** A decoder used by synchronous reads must not produce a promise. */
export type SyncDecoder<T> = Decoder<T>
  & (Extract<T, PromiseLike<unknown>> extends never ? unknown : never);

/** Transform the current contents into the replacement value. */
export type Updater<T> = (current: T) => T | PromiseLike<T>;

/** A blocking transformation must return its replacement immediately. */
export type SyncUpdater<T> = (current: T) => T;

/** One string or byte sequence, including a Node.js Buffer. */
export type WriteChunk = string | Uint8Array;

/** Async writes accept a single chunk or a source consumed once in order. */
export type WriteData = WriteChunk | Iterable<WriteChunk> | AsyncIterable<WriteChunk>;

/** Outcome of a text, binary or JSON write. */
export type WriteResult = 'written' | 'unchanged';

/** Read and replace existing text using the same encoding in both directions. */
export type UpdateOptions = Pick<WriteOptions, 'encoding' | 'atomic' | 'ifChanged' | 'signal'>;

/** Read existing UTF-8 JSON and serialize the replacement with optional indentation. */
export type JsonUpdateOptions = Pick<JsonWriteOptions, 'spaces' | 'atomic' | 'ifChanged' | 'signal'>;

/** Serialize UTF-8 JSON using the same replacement options as write. */
export interface JsonWriteOptions extends Omit<WriteOptions, 'encoding' | 'flag'> {
  /** Indent JSON by 0 through 10 spaces. Defaults to compact output. */
  spaces?: number;
}

/** Settings for creating, replacing or appending to a file. */
export interface WriteOptions {
  /** Create missing parent directories using the process umask. Defaults to false. */
  parents?: boolean;

  /** Skip identical bytes. Requires flag 'w' and a single chunk. Defaults to false. */
  ifChanged?: boolean;

  /**
   * Write a temporary file and rename it over the target. Defaults to false. Links are rejected.
   */
  atomic?: boolean;

  /** Creation mode before the process umask. Defaults to 0o666. Existing rwx bits are preserved. */
  mode?: number;

  /** Encoding for string data. Defaults to 'utf8'. */
  encoding?: BufferEncoding;

  /**
   * Defaults to 'w'. Use 'a' to append or 'wx' for exclusive creation. Atomic or conditional
   * writes only accept 'w'.
   */
  flag?: string;

  /** Request cancellation. An interrupted ordinary write can leave partial data. */
  signal?: AbortSignal;
}

/** Select paths from glob matches in the current context. */
export interface GlobOptions {
  /** Return only entries of this type. Omit to include all matching entries. */
  type?: EntryType;

  /** Glob patterns relative to pwd. Use forward slashes for pattern separators. */
  exclude?: readonly string[];

  /** Request cancellation between matches. Synchronous searches check before starting. */
  signal?: AbortSignal;
}

/** Controls the depth and link handling of a lazy directory walk. */
export interface WalkOptions {
  /**
   * Glob patterns relative to the starting directory. Exclude matches and their descendants
   * before filtering.
   */
  exclude?: readonly string[];

  /** Return false to skip an entry and its descendants. Runs synchronously. */
  filter?: (entry: WalkEntry) => boolean;

  /** Stop iteration when the signal is aborted. */
  signal?: AbortSignal;

  /** Defaults to 'preserve'. Following a cycle raises ELOOP. */
  symlinks?: SymlinkPolicy;

  /**
   * Maximum depth relative to the starting directory. Zero yields nothing. Omit for unlimited
   * depth.
   */
  maxDepth?: number;
}

/** Entry classification after applying the walk's symlink policy. */
export type EntryType = 'file' | 'directory' | 'symlink' | 'other';

/**
 * A descendant as observed during traversal. The selected link policy determines the reported
 * file type.
 */
export interface WalkEntry {
  /** Path relative to the context's pwd, including any starting subdirectory. */
  readonly path: string;

  /** Absolute path through the traversed tree. */
  readonly absolutePath: string;

  /** File type reported under the selected symlink policy. */
  readonly type: EntryType;

  /** Last component of the path. */
  readonly name: string;

  /** Distance from the starting directory. Immediate children have depth 1. */
  readonly depth: number;

  /** Whether the visited entry is a regular file. */
  isFile(): boolean;

  /** Whether the visited entry is a directory. */
  isDirectory(): boolean;

  /** Whether the entry is a link reported in preserve mode. */
  isSymbolicLink(): boolean;
}

/** Path operations shared by asynchronous and synchronous contexts. */
export interface FileSystemPaths {
  /** Absolute base directory captured when the context was created. */
  readonly pwd: string;

  /**
   * Resolve a path against pwd without accessing the filesystem. Absolute paths can point outside
   * pwd.
   */
  resolve(path: string): string;
}

/** A destination directory path or a context whose pwd supplies the destination. */
export type Directory = string | FileSystemPaths;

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

  /** Visit descendants depth first, excluding the starting directory. Defaults to `pwd`. */
  walk(path?: string, options?: WalkOptions): AsyncIterableIterator<WalkEntry>;

  /** Yield matching paths relative to pwd using Node.js glob patterns. */
  glob(pattern: string | readonly string[], options?: GlobOptions): AsyncIterableIterator<string>;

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

  /** Whether the target is a regular file. Missing targets return false. */
  isFile(path: string): Promise<boolean>;

  /** Whether the target is a directory. Missing targets return false. */
  isDirectory(path: string): Promise<boolean>;

  /** Return metadata for the entry itself, including a dangling link. */
  lstat(path: string): Promise<Stats>;

  /** Read the entire file as text. The default encoding is UTF-8. */
  read(path: string, options?: BufferEncoding | ReadOptions): Promise<string>;

  /** Yield text lines without LF or CRLF. Closing the iterator closes the file. */
  readLines(path: string, options?: BufferEncoding | ReadOptions): AsyncIterableIterator<string>;

  /** Read text or return undefined only when the path is missing. */
  readIfExists(path: string, options?: BufferEncoding | ReadOptions): Promise<string | undefined>;

  /** Read the entire file as raw bytes. */
  readBuffer(path: string, options?: Omit<ReadOptions, 'encoding'>): Promise<Buffer>;

  /** Return a native file stream immediately. Open and read errors surface on the stream. */
  createReadStream(path: string, options?: BufferEncoding | ReadStreamOptions): ReadStream;

  /** Open a file-backed Blob. Keep the file available and unchanged until reading finishes. */
  openBlob(path: string, options?: OpenBlobOptions): Promise<Blob>;

  /** Hash a file in blocks. Pass an algorithm name or options. Defaults to SHA-256 in hex. */
  hash(path: string, options?: string | HashOptions): Promise<string>;

  /** Compare file contents byte for byte. A missing file raises ENOENT. */
  equals(left: string, right: string, options?: EqualsOptions): Promise<boolean>;

  /** Write text, bytes or successive chunks without inserting separators. */
  write(path: string, data: WriteData, options?: WriteOptions): Promise<WriteResult>;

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

  /** Create a link at `path`. Resolve both `target` and `path` against `pwd`. */
  symlink(target: string, path: string): Promise<void>;

  /** Read the stored target of a symbolic link as text. Defaults to UTF-8. */
  readlink(path: string, options?: { encoding?: BufferEncoding }): Promise<string>;

  /**
   * Resolve an existing path to its canonical absolute path, following links. Defaults to UTF-8.
   */
  realpath(path: string, options?: { encoding?: BufferEncoding }): Promise<string>;
}

/** An immutable directory context with blocking I/O. Failures throw synchronously. */
export interface FileSystemSync extends FileSystemPaths {
  /** Derive a new context without changing this one or creating any directories. */
  at(path: string): FileSystemSync;

  /**
   * Create a unique child of pwd. Use `using` to remove the directory and its contents on scope
   * exit.
   */
  tempDir(prefix?: string): TemporaryFileSystemSync;

  /** Visit descendants depth first, excluding the starting directory. Defaults to `pwd`. */
  walk(path?: string, options?: WalkOptions): IterableIterator<WalkEntry>;

  /** Collect matching paths relative to pwd using Node.js glob patterns. */
  glob(pattern: string | readonly string[], options?: GlobOptions): string[];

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

  /** Whether the target is a regular file. Missing targets return false. */
  isFile(path: string): boolean;

  /** Whether the target is a directory. Missing targets return false. */
  isDirectory(path: string): boolean;

  /** Return metadata for the entry itself, including a dangling link. */
  lstat(path: string): Stats;

  /** Read the entire file as text. The default encoding is UTF-8. */
  read(path: string, options?: BufferEncoding | ReadOptions): string;

  /** Yield text lines without LF or CRLF. Closing the iterator closes the file. */
  readLines(path: string, options?: BufferEncoding | ReadOptions): IterableIterator<string>;

  /** Read text or return undefined only when the path is missing. */
  readIfExists(path: string, options?: BufferEncoding | ReadOptions): string | undefined;

  /** Read the entire file as raw bytes. */
  readBuffer(path: string, options?: Omit<ReadOptions, 'encoding'>): Buffer;

  /** Hash a file in blocks. Pass an algorithm name or options. Defaults to SHA-256 in hex. */
  hash(path: string, options?: string | HashOptions): string;

  /** Compare file contents byte for byte. A missing file raises ENOENT. */
  equals(left: string, right: string, options?: EqualsOptions): boolean;

  /** Write text or bytes. Return 'unchanged' only when ifChanged skips an identical file. */
  write(path: string, data: WriteChunk, options?: WriteOptions): WriteResult;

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

  /** Create a link at `path`. Resolve both `target` and `path` against `pwd`. */
  symlink(target: string, path: string): void;

  /** Read the stored target of a symbolic link as text. Defaults to UTF-8. */
  readlink(path: string, options?: { encoding?: BufferEncoding }): string;

  /**
   * Resolve an existing path to its canonical absolute path, following links. Defaults to UTF-8.
   */
  realpath(path: string, options?: { encoding?: BufferEncoding }): string;
}

/** A directory context that removes its own tree on asynchronous disposal. */
export interface TemporaryFileSystem extends FileSystem, AsyncDisposable {}

/** A synchronous directory context that removes its own tree on disposal. */
export interface TemporaryFileSystemSync extends FileSystemSync, Disposable {}
