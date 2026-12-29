/** Public previews share the same lifetime. Each operation rechecks its own inputs. */

interface Preview {
  readonly changes: readonly unknown[];
}

/** Keep the same error for a changed input and a second application attempt. */
export function stale() {
  return Object.assign(new Error('Directory state changed since preview'), { code: 'ERR_FS_STALE_PLAN' });
}

/** Spend the plan before checking cancellation or yielding to another caller. */
function claimOnce(signal: AbortSignal | undefined) {
  let used = false;
  return () => {
    if (used) throw stale();
    used = true;
    signal?.throwIfAborted();
  };
}

/** Reject even an immediate failure through the promise returned by apply(). */
export function createPlan<P extends Preview, R>(
  preview: P, signal: AbortSignal | undefined, run: () => Promise<R>
) {
  const claim = claimOnce(signal);
  return Object.freeze({
    ...preview,
    async apply() {
      claim();
      return run();
    }
  });
}

/** Throw on the caller's thread for blocking plans. */
export function createPlanSync<P extends Preview, R>(
  preview: P, signal: AbortSignal | undefined, run: () => R
) {
  const claim = claimOnce(signal);
  return Object.freeze({
    ...preview,
    apply() {
      claim();
      return run();
    }
  });
}
