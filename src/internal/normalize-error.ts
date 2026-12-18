/**
 * Normalizes values thrown by callbacks and traversal workers at error boundaries.
 * Callers decide when to stop work or propagate a failure. This module preserves
 * existing errors, including their filesystem codes.
 */

/** Preserve native errors and wrap arbitrary thrown values for consistent propagation. */
export function normalizeError(reason: unknown): Error {
  try {
    return reason instanceof Error || Error.isError(reason) ? reason : new Error(String(reason));
  }
  catch {
    // A user-supplied filter can throw a value that cannot be stringified.
    return new Error('Unable to convert the thrown value to a string');
  }
}
