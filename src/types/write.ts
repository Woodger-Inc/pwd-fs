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

/** Options for direct output to a native Node.js write stream. */
export interface WriteStreamOptions {
  /** File open flag. Defaults to 'w'. Use 'a' to append or 'wx' for exclusive creation. */
  flag?: string;

  /** Permissions requested for a new file before the process umask. Defaults to 0o666. */
  mode?: number;

  /** First byte to write. Use 'r+' for positional writes to an existing file. */
  start?: number;

  /** Default encoding of string chunks. Defaults to UTF-8. */
  encoding?: BufferEncoding;

  /** Positive buffer threshold in bytes. */
  highWaterMark?: number;

  /** Check before opening and destroy the stream on cancellation. */
  signal?: AbortSignal;
}

/** Read and replace existing text using the same encoding in both directions. */
export type UpdateOptions = Pick<WriteOptions, 'encoding' | 'atomic' | 'durable' | 'ifChanged' | 'signal'>;

/** Settings for creating, replacing or appending to a file. */
export interface WriteOptions {
  /** Create missing parent directories using the process umask. Defaults to false. */
  parents?: boolean;

  /** Skip identical bytes. Requires flag 'w'. Streaming sources also require atomic: true. */
  ifChanged?: boolean;

  /**
   * Publish a complete temporary file. Replace with 'w' or create exclusively with 'wx'.
   * Exclusive publication needs hard link support. Defaults to false.
   */
  atomic?: boolean;

  /**
   * Sync file data before closing and the containing directories on POSIX.
   * Defaults to false. Independent of atomic publication. Memory volumes reject with ENOTSUP.
   */
  durable?: boolean;

  /** Creation mode before the process umask. Defaults to 0o666. Existing rwx bits are preserved. */
  mode?: number;

  /** Encoding for string data. Defaults to 'utf8'. */
  encoding?: BufferEncoding;

  /**
   * Defaults to 'w'. Use 'a' to append or 'wx' for exclusive creation. Atomic or conditional
   * writes accept 'w'. Atomic writes without ifChanged also accept 'wx'.
   */
  flag?: string;

  /** Request cancellation. An interrupted ordinary write can leave partial data. */
  signal?: AbortSignal;
}

/** Settings for appending one or more chunks without replacing the file. */
export type AppendOptions = Pick<WriteOptions, 'parents' | 'mode' | 'encoding' | 'durable' | 'signal'>;

/** Creation settings used when touching a missing path. */
export type TouchOptions = Pick<WriteOptions, 'parents' | 'mode'>;
