import type { SymlinkPolicy, TraversalOptions } from './traversal';

/** Options shared by copyInto and copyTo for files, links and directory trees. */
export interface CopyOptions extends TraversalOptions {
  /**
   * Skip matches before filtering or following links. Match descendants relative to the source
   * and the source by basename.
   */
  exclude?: readonly string[];

  /** Replace an existing destination. Defaults to false. Directories are never merged. */
  overwrite?: boolean;

  /**
   * Publish one regular file by rename with overwrite or by hard link for exclusive creation.
   * Defaults to false. Directories and preserved source links are unsupported.
   */
  atomic?: boolean;

  /**
   * Sync the copied regular file before close and its containing directories on POSIX.
   * Defaults to false. Memory volumes reject with ENOTSUP.
   */
  durable?: boolean;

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

/** Rename directly or stage a copy when the two paths are on different filesystems. */
export interface MoveOptions extends TraversalOptions {
  /** Allow replacement where the platform supports rename over the destination. */
  overwrite?: boolean;

  /** Create missing parent directories at the destination. Defaults to false. */
  parents?: boolean;
}
