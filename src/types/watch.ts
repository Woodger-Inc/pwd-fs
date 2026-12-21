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
