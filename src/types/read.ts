/** Options for reading text. `readBuffer` accepts only `flag` and `signal`. */
export interface ReadOptions {
  /** Text encoding for the result. Defaults to 'utf8'. */
  encoding?: BufferEncoding;

  /** File open flag. Defaults to 'r'. */
  flag?: string;

  /**
   * Request cancellation. Synchronous reads check before opening the file.
   * Both line iterators also check between blocks and lines.
   */
  signal?: AbortSignal;
}

/** Options for a read-only Node.js file stream. Offsets are measured in bytes. */
export interface ReadStreamOptions {
  /** First byte to read, counting from zero. Defaults to the beginning of the file. */
  start?: number;

  /** Last byte to read, inclusive. Omit to read through the end of the file. */
  end?: number;

  /** Decode chunks as text. Omit to receive Buffer chunks. */
  encoding?: BufferEncoding;

  /** Positive buffer threshold in bytes. Defaults to 64 KiB. */
  highWaterMark?: number;

  /** Destroy the stream with an AbortError when cancelled. */
  signal?: AbortSignal;
}

/** Options for opening a file-backed Blob. */
export interface OpenBlobOptions {
  /** MIME type for the Blob. Defaults to an empty string. */
  type?: string;

  /** Cancel opening the Blob. Subsequent reads are independent of this signal. */
  signal?: AbortSignal;
}

/** Hash the raw file bytes and encode the resulting digest as text. */
export interface HashOptions {
  /** Algorithm accepted by Node.js createHash. Defaults to 'sha256'. */
  algorithm?: string;

  /** Output encoding of the digest. Defaults to 'hex'. */
  encoding?: 'hex' | 'base64' | 'base64url';

  /** Request cancellation before opening the file or between reads. */
  signal?: AbortSignal;
}

/** Compare the contents of two files. */
export interface EqualsOptions {
  /** Request cancellation before opening files or between reads. */
  signal?: AbortSignal;
}

/** Read at most length bytes from a zero-based position without decoding them. */
export interface ReadRangeOptions {
  /** Position of the first byte. Defaults to zero. */
  offset?: number;

  /** Maximum number of bytes to return. */
  length: number;

  /** Request cancellation before opening the file or between reads. */
  signal?: AbortSignal;
}

/** Select recent UTF-8 lines and optionally keep reading the named file. */
export interface TailOptions {
  /** Initial lines to return. Defaults to 10. Use zero to follow only new records. */
  lines?: number;

  /** Wait for more LF-terminated lines, following the path across rotation. Defaults to false. */
  follow?: boolean;

  /** Recheck the path after this many milliseconds without a notification. Defaults to 1000. */
  pollInterval?: number;

  /** Positive maximum line size in bytes, excluding LF or CRLF. Unlimited by default. */
  maxLineBytes?: number;

  /** Close the iterator and reject pending reads with the cancellation reason. */
  signal?: AbortSignal;
}
