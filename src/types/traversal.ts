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
