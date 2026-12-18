export function normalizeError(reason: unknown): Error {
  try {
    return reason instanceof Error || Error.isError(reason) ? reason : new Error(String(reason));
  }
  catch {
    // A user-supplied filter can throw a value that cannot be stringified.
    return new Error('Unable to convert the thrown value to a string');
  }
}
