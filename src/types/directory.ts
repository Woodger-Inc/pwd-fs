/** Check for existence (`e`), read (`r`), write (`w`) or execute (`x`) access. */
export type AccessMode = 'e' | 'r' | 'w' | 'x';

/** Creation settings for all missing directories in a path. */
export interface MkdirOptions {
  /**
   * On POSIX, override the process umask for new directories only. Omit for native creation
   * permissions.
   */
  umask?: number;
}

/** Options shared by directory context factories. */
export interface FileSystemOptions {
  /** Keep derived contexts and path operations inside the initial directory. Defaults to false. */
  restricted?: boolean;
}

/** Select the initial working directory inside a private memory volume. */
export interface MemoryFileSystemOptions extends FileSystemOptions {
  /** Resolve relative to the volume root. Initial entries are relative to this directory. */
  root?: string;
}

/** Path operations shared by asynchronous and synchronous contexts. */
export interface FileSystemPaths {
  /** Absolute base directory captured when the context was created. */
  readonly pwd: string;

  /** Absolute boundary shared by restricted contexts. Absent for unrestricted contexts. */
  readonly root?: string;

  /**
   * Resolve a path against pwd without accessing the filesystem. Reject paths outside root
   * with ERR_FS_OUTSIDE_ROOT when restricted.
   */
  resolve(path: string): string;
}

/** A directory path or a context on the same storage volume. Foreign contexts raise EXDEV. */
export type Directory = string | FileSystemPaths;

/** Initial paths on a new memory volume. Use null for an empty directory. */
export type MemoryFiles = Readonly<Record<string, string | Uint8Array | null>>;

/** Options for locating the nearest ancestor containing a named entry. */
export interface FindUpOptions {
  /** Last directory to inspect, inclusive. Defaults to the restricted root or the volume root. */
  stopAt?: string;

  /** Check the entry itself, including symbolic links. Omit to accept any type. */
  type?: import('./traversal').EntryType;

  /** Stop searching before the next lookup. */
  signal?: AbortSignal;
}
