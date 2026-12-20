/** Reject thenables before a synchronous decoder or transformation can supply a value. */
export function syncResult<T>(result: T, callback: string): T {
  if (result !== null && (typeof result === 'object' || typeof result === 'function')
    && 'then' in result && typeof result.then === 'function') {
    // A rejected callback promise must not also cause an unhandled rejection.
    if (result instanceof Promise) void result.catch(() => undefined);
    throw new TypeError('A synchronous ' + callback + ' cannot return a promise');
  }

  return result;
}
