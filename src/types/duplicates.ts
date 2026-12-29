import type { ScanOptions } from './snapshot';

/** Select regular files to compare, counting each hard-linked file once. */
export interface FindDuplicatesOptions extends ScanOptions {
  /** Minimum file size in bytes, inclusive. Defaults to 0. */
  minSize?: number;
}

/** Two or more distinct files with identical bytes. */
export interface DuplicateGroup {
  /** Logical size in bytes of each file in this group. */
  readonly size: number;

  /** Paths relative to pwd, in ascending order. */
  readonly paths: readonly string[];
}
