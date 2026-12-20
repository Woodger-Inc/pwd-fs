import fs from 'node:fs';

/** Tie the descriptor to its using scope, including failures during a buffer transfer. */
export function openSync(file: string, flags: string, mode?: number) {
  const fd = fs.openSync(file, flags, mode);

  return {
    fd,
    /** Close the descriptor when its owning scope exits. */
    [Symbol.dispose]: () => fs.closeSync(fd)
  };
}
