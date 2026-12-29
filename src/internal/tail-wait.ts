import { addAbortListener } from 'node:events';
import type { FSWatcher } from 'node:fs';
import path from 'node:path';
import type { FileSystemAdapter } from '../adapters/adapter';

/**
 * Watch the parent so a new entry at the original path can wake the reader.
 * Coalesce events to one hint. Periodic checks also cover lost events and
 * volumes where the directory cannot be watched.
 */
export function tailWait(io: FileSystemAdapter, file: string, interval: number, signal: AbortSignal) {
  const name = path.basename(file);
  let watcher: FSWatcher | undefined;
  let wake: (() => void) | undefined;
  let pending = false;

  function close() {
    watcher?.close();
    watcher = undefined;
  }

  try {
    watcher = io.fs.watch(path.dirname(file), { persistent: false }, (_event, child) => {
      if (child && child !== name) return;
      if (wake) wake();
      else pending = true;
    });
    watcher.once('error', close);
  }
  catch (error) {
    // A missing parent, unsupported watch or watch limit still allows polling.
    if (!(error instanceof Error && 'code' in error)) throw error;
  }

  return {
    /** Only one read can wait at a time. Never accumulate timers while the consumer is busy. */
    async wait() {
      signal.throwIfAborted();
      if (pending) {
        pending = false;
        return;
      }
      await new Promise<void>(resolve => {
        const timer = setTimeout(resume, interval);
        const listener = addAbortListener(signal, resume);
        function resume() {
          clearTimeout(timer);
          listener[Symbol.dispose]();
          wake = undefined;
          resolve();
        }
        wake = resume;
      });
      signal.throwIfAborted();
    },
    [Symbol.dispose]: close
  };
}
