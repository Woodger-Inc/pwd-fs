import type { WriteOptions } from './write';

/** Validate or transform a parsed JSON value. Asynchronous reads also await the result. */
export type Decoder<T> = (value: unknown) => T;

/** A decoder used by synchronous reads must not produce a promise. */
export type SyncDecoder<T> = Decoder<T>
  & (Extract<T, PromiseLike<unknown>> extends never ? unknown : never);

/** Read existing UTF-8 JSON and serialize the replacement with optional indentation. */
export type JsonUpdateOptions = Pick<
  JsonWriteOptions, 'spaces' | 'atomic' | 'durable' | 'ifChanged' | 'signal'
>;

/** Serialize UTF-8 JSON using the same replacement options as write. */
export interface JsonWriteOptions extends Omit<WriteOptions, 'encoding' | 'flag'> {
  /** Indent JSON by 0 through 10 spaces. Defaults to compact output. */
  spaces?: number;
}

/** Location and original UTF-8 text of a JSON Lines record, without its line ending. */
export interface JsonLineInfo {
  readonly path: string;
  readonly lineNumber: number;
  readonly line: string;
}

/** Validate or transform one parsed value with its original source location. */
export type JsonLineDecoder<T> = (value: unknown, info: JsonLineInfo) => T;

/** Synchronous JSON Lines decoders must return an immediate result. */
export type SyncJsonLineDecoder<T> = JsonLineDecoder<T>
  & (Extract<T, PromiseLike<unknown>> extends never ? unknown : never);

/** Read one UTF-8 JSON value per line. */
export interface JsonLinesReadOptions {
  /** Positive maximum record size in bytes, excluding LF or CRLF. No limit by default. */
  maxLineBytes?: number;

  /** Check before opening the file and between blocks and records. */
  signal?: AbortSignal;
}

/** Publish a sequence of compact, newline-terminated JSON values. */
export interface JsonLinesWriteOptions extends Omit<JsonWriteOptions, 'spaces'> {
  /** Replace by default. Use 'wx' to create a new file exclusively. */
  flag?: 'w' | 'wx';
}

/** Append records to a JSON Lines file with optional parent creation. */
export type JsonLinesAppendOptions = Pick<WriteOptions, 'parents' | 'mode' | 'durable' | 'signal'>;
