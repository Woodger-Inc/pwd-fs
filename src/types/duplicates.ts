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

/** Opt into sharing file contents and metadata through hard links. */
export interface DeduplicationOptions extends FindDuplicatesOptions {
  /** Required because an in-place write through any of the names will affect all of them. */
  strategy: 'hardlink';
}

/** Replace the destination with a hard link to the source. Both paths are relative to pwd. */
export interface DeduplicationChange {
  readonly source: string;
  readonly destination: string;
  readonly size: number;
}

/** Completed replacements in application order. */
export interface DeduplicationResult {
  readonly applied: readonly DeduplicationChange[];
}

interface DeduplicationPreview {
  readonly changes: readonly DeduplicationChange[];
  /** Logical bytes in the copies to replace. Actual space recovered depends on storage. */
  readonly reclaimableBytes: number;
}

/** A read-only preview that can be applied once after rechecking its files. */
export interface DeduplicationPlan extends DeduplicationPreview {
  apply(): Promise<DeduplicationResult>;
}

/** A blocking preview with the same validation and one-use rule. */
export interface DeduplicationPlanSync extends DeduplicationPreview {
  apply(): DeduplicationResult;
}
