/** Transform the current contents into the replacement value. */
export type Updater<T> = (current: T) => T | PromiseLike<T>;

/** A blocking transformation must return its replacement immediately. */
export type SyncUpdater<T> = (current: T) => T;

/** One string or byte sequence, including a Node.js Buffer. */
export type WriteChunk = string | Uint8Array;

/** Async writes accept a single chunk or a source consumed once in order. */
export type WriteData = WriteChunk | Iterable<WriteChunk> | AsyncIterable<WriteChunk>;

/** Outcome of a text, binary or JSON write. */
export type WriteResult = 'written' | 'unchanged';

/** Read and replace existing text using the same encoding in both directions. */
export type UpdateOptions = Pick<WriteOptions, 'encoding' | 'atomic' | 'ifChanged' | 'signal'>;

/** Settings for creating, replacing or appending to a file. */
export interface WriteOptions {
  /** Create missing parent directories using the process umask. Defaults to false. */
  parents?: boolean;

  /** Skip identical bytes. Requires flag 'w'. Streaming sources also require atomic: true. */
  ifChanged?: boolean;

  /**
   * Write a temporary file and rename it over the target. Defaults to false. Links are rejected.
   */
  atomic?: boolean;

  /** Creation mode before the process umask. Defaults to 0o666. Existing rwx bits are preserved. */
  mode?: number;

  /** Encoding for string data. Defaults to 'utf8'. */
  encoding?: BufferEncoding;

  /**
   * Defaults to 'w'. Use 'a' to append or 'wx' for exclusive creation. Atomic or conditional
   * writes only accept 'w'.
   */
  flag?: string;

  /** Request cancellation. An interrupted ordinary write can leave partial data. */
  signal?: AbortSignal;
}
