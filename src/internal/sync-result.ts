import { isPromise } from 'node:util/types';

/** Reject thenables before a synchronous decoder or transformation can supply a value. */
export function syncResult<T>(result: T, callback: string): T {
  if (result !== null && (typeof result === 'object' || typeof result === 'function')
    && 'then' in result && typeof result.then === 'function') {
    // Handle rejections from native promises across JavaScript contexts.
    if (isPromise(result)) void result.catch(() => undefined);
    throw new TypeError('A synchronous ' + callback + ' cannot return a promise');
  }

  return result;
}
