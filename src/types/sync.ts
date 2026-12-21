import type { ScanOptions } from './snapshot';

/** Select the same paths on both sides of a one-way synchronization. */
export interface SyncOptions extends ScanOptions {
  /** Remove destination-only entries and allow type changes. Defaults to false. */
  prune?: boolean;
}

/** One planned operation. Paths are relative to the destination root. */
export interface SyncChange {
  readonly type: 'create' | 'update' | 'remove';
  readonly path: string;
  readonly entryType: 'file' | 'directory' | 'symlink';
}

/** Operations completed in application order. An up-to-date destination yields an empty list. */
export interface SyncResult {
  readonly applied: readonly SyncChange[];
}

/** A preview bound to the original source, destination and exclusions. */
export interface SyncPlan {
  readonly changes: readonly SyncChange[];
  /** Recheck both trees before applying the preview once. */
  apply(): Promise<SyncResult>;
}

/** A blocking preview with the same checks as SyncPlan. */
export interface SyncPlanSync {
  readonly changes: readonly SyncChange[];
  /** Recheck both trees before applying the preview once. */
  apply(): SyncResult;
}
