import type { SymlinkPolicy, TraversalOptions } from './traversal';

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
