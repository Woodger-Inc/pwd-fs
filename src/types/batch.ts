import type { CopyToOptions, MoveOptions } from './copy';
import type { Directory, MkdirOptions } from './directory';
import type { JsonWriteOptions } from './json';
import type { RemoveOptions } from './traversal';
import type { WriteChunk, WriteOptions } from './write';

/** Cancel planning or stop applying operations. Completed changes remain visible. */
export interface BatchOptions {
  signal?: AbortSignal;
}

/** Record operations in call order. Each call captures its arguments and returns immediately. */
export interface Batch {
  /** Create missing directories, including parents. Defaults to the working directory. */
  mkdir(path?: string, options?: MkdirOptions): void;

  /** Capture one string or byte sequence for atomic replacement. */
  write(
    path: string,
    data: WriteChunk,
    options?: Pick<WriteOptions, 'parents' | 'ifChanged' | 'mode' | 'encoding'>
  ): void;

  /** Serialize once during recording, before any changes are applied. */
  writeJson(
    path: string,
    value: unknown,
    options?: Pick<JsonWriteOptions, 'parents' | 'ifChanged' | 'mode' | 'spaces'>
  ): void;

  /** Copy a file, link or directory to an exact destination, preserving links. */
  copyTo(
    source: string,
    destination: string,
    options?: Pick<CopyToOptions, 'overwrite' | 'parents' | 'umask'>
  ): void;

  /** Copy under the source basename into an existing directory on this volume. */
  copyInto(
    source: string,
    directory: Directory,
    options?: Pick<CopyToOptions, 'overwrite' | 'umask'>
  ): void;

  /** Move to an exact destination. Replacement requires explicit permission. */
  move(source: string, destination: string, options?: Pick<MoveOptions, 'overwrite' | 'parents'>): void;

  /** Delete one entry. A nonempty directory requires recursive removal. */
  remove(path: string, options?: Pick<RemoveOptions, 'recursive' | 'force'>): void;

  /** Remove all descendants while keeping the directory itself. */
  emptyDir(path: string): void;
}

/** One effective operation. Paths are relative to the context that created the batch. */
export interface BatchChange {
  /** Zero-based position among all recorded calls, including skipped operations. */
  readonly index: number;
  readonly type: keyof Batch;
  readonly path: string;
  /** Original path of a copy or move. The destination is in path. */
  readonly source?: string;
  readonly effect: 'create' | 'replace' | 'remove' | 'empty';
}

/** Operations completed in application order. */
export interface BatchResult {
  readonly applied: readonly BatchChange[];
}

/** A read-only preview that can be applied once. */
export interface BatchPlan {
  readonly changes: readonly BatchChange[];
  apply(): Promise<BatchResult>;
}

/** A blocking preview with the same checks as the asynchronous plan. */
export interface BatchPlanSync {
  readonly changes: readonly BatchChange[];
  apply(): BatchResult;
}
