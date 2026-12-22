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

/** A directory path or a context on the same storage volume. Foreign contexts raise EXDEV. */
export type Directory = string | FileSystemPaths;

/** Initial paths on a new memory volume. Use null for an empty directory. */
export type MemoryFiles = Readonly<Record<string, string | Uint8Array | null>>;

/** Options for locating the nearest ancestor containing a named entry. */
export interface FindUpOptions {
  /** Last directory to inspect, relative to pwd or absolute. Defaults to the volume root. */
  stopAt?: string;

  /** Check the entry itself, including symbolic links. Omit to accept any type. */
  type?: import('./traversal').EntryType;

  /** Stop searching before the next lookup. */
  signal?: AbortSignal;
}
