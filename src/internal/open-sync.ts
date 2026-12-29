import type { FileSystemAdapter } from '../adapters/adapter';

/** Tie the descriptor to its using scope, including failures during a buffer transfer. */
export function openSync(io: FileSystemAdapter, file: string, flags: string | number, mode?: number) {
  const fd = io.fs.openSync(file, flags, mode);

  return {
    fd,
    /** Close the descriptor when its owning scope exits. */
    [Symbol.dispose]: () => io.fs.closeSync(fd)
  };
}
