import type { WriteOptions } from './write';

/** Validate or transform a parsed JSON value. Asynchronous reads also await the result. */
export type Decoder<T> = (value: unknown) => T;

/** A decoder used by synchronous reads must not produce a promise. */
export type SyncDecoder<T> = Decoder<T>
  & (Extract<T, PromiseLike<unknown>> extends never ? unknown : never);

/** Read existing UTF-8 JSON and serialize the replacement with optional indentation. */
export type JsonUpdateOptions = Pick<JsonWriteOptions, 'spaces' | 'atomic' | 'ifChanged' | 'signal'>;

/** Serialize UTF-8 JSON using the same replacement options as write. */
export interface JsonWriteOptions extends Omit<WriteOptions, 'encoding' | 'flag'> {
  /** Indent JSON by 0 through 10 spaces. Defaults to compact output. */
  spaces?: number;
}
