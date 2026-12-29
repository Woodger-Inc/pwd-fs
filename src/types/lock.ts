/** Cooperative lock on the resolved resource name. Timing options apply only to acquisition. */
export interface LockOptions {
  /** Create missing parent directories before acquiring the lock. Defaults to false. */
  parents?: boolean;

  /** Milliseconds to wait on contention. Defaults to 5000. Zero makes a single attempt. */
  timeout?: number;

  /** Milliseconds between acquisition attempts. Defaults to 50. */
  retryInterval?: number;

  /** Cancel acquisition. Once the callback starts, the lock stays held until it settles. */
  signal?: AbortSignal;
}

/** A synchronous lock makes one attempt without blocking the event loop to wait for a peer. */
export type SyncLockOptions = Pick<LockOptions, 'parents' | 'signal'>;
