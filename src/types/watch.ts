import type { SnapshotChange, SnapshotOptions } from './snapshot';

/** Controls for a lazy filesystem event subscription. */
export interface WatchOptions {
  /** Watch descendants of the selected directory. Defaults to false. */
  recursive?: boolean;

  /** Maximum number of pending events before requesting a rescan. Defaults to 2048. */
  maxQueue?: number;

  /** Close the subscription and reject pending reads with the cancellation reason. */
  signal?: AbortSignal;
}

/** Paths are relative to pwd. A named change can indicate creation, modification or removal. */
export type WatchEvent =
  | { readonly type: 'change'; readonly path: string }
  | { readonly type: 'rescan'; readonly path: string; readonly reason: 'overflow' | 'unknown' };

/** Compare directory snapshots after a burst of notifications or a periodic rescan. */
export interface WatchChangesOptions extends WatchOptions, SnapshotOptions {
  /** Milliseconds of quiet before scanning. Defaults to 100. Zero disables the delay. */
  debounce?: number;

  /** Milliseconds between checks for silently missed changes. Defaults to zero (disabled). */
  rescanInterval?: number;
}

/** Nonempty changes since the previous scan. Paths are relative to the calling context. */
export interface ChangeWatcher extends AsyncIterableIterator<readonly SnapshotChange[], undefined> {
  /** Start observing and wait for the initial snapshot without consuming a change. */
  ready(): Promise<void>;

  /** Close the watcher, complete pending reads and wait for active I/O to settle. */
  return(): Promise<IteratorResult<readonly SnapshotChange[], undefined>>;
}
