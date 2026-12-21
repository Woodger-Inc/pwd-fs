import type { TraversalOptions } from './traversal';

/** Select descendants using patterns relative to the requested directory. */
export interface ScanOptions extends TraversalOptions {
  /** Omit matching paths and their descendants without following links. */
  exclude?: readonly string[];
}

/** Choose fast metadata or byte-level comparison for regular files. */
export interface SnapshotOptions extends ScanOptions {
  /** Include SHA-256 digests. Defaults to false. */
  hash?: boolean;
}

/** A path relative to the selected root. Links retain their stored target. */
export type SnapshotEntry = {
  readonly path: string;
} & (
  | { readonly type: 'file'; readonly size: number; readonly mtimeMs: number; readonly hash?: string }
  | { readonly type: 'symlink'; readonly target: string }
  | { readonly type: 'directory' | 'other' }
);

/** Immutable listing in ascending path order. The root itself is omitted. */
export interface DirectorySnapshot {
  readonly root: string;
  readonly entries: readonly SnapshotEntry[];
}

/** One difference between two snapshots in the direction before → after. */
export interface SnapshotChange {
  readonly path: string;
  readonly type: 'added' | 'removed' | 'modified' | 'typeChanged';
}

/** Portable path and content information without timestamps or absolute root. */
export type ManifestEntry = {
  readonly path: string;
} & (
  | { readonly type: 'file'; readonly size: number; readonly hash: string }
  | { readonly type: 'symlink'; readonly target: string }
  | { readonly type: 'directory' }
);

/** JSON representation of a reproducible tree listing. */
export interface Manifest {
  readonly version: 1;
  readonly algorithm: 'sha256';
  readonly entries: readonly ManifestEntry[];
}

/** Paths use the manifest's forward-slash separators. Type changes count as modifications. */
export interface VerificationResult {
  readonly valid: boolean;
  readonly missing: readonly string[];
  readonly unexpected: readonly string[];
  readonly modified: readonly string[];
}
