/**
 * Own an exclusively created temporary file. Keep writes on the original
 * descriptor and check the directory entry before removing it on disposal.
 */

import { randomUUID } from 'node:crypto';
import type fs from 'node:fs';
import type { FileSystemAdapter } from '../adapters/adapter';
import { ifPresentSync, ignoreMissing } from '../internal/paths';
import { writeSource } from '../internal/write-source';
import type { TemporaryFile, TemporaryFileSync } from '../types';

/** A different file or link may now occupy the original name. */
function sameFile(owner: fs.BigIntStats, entry?: fs.BigIntStats) {
  return entry?.isFile() && owner.dev === entry.dev && owner.ino === entry.ino;
}

/** Refuse writes after disposal, even if the OS has reused the descriptor. */
function closedFile(path: string) {
  return Object.assign(new Error('Temporary file is closed'), { code: 'EBADF', path });
}

/** Keep the handle private so disposal always owns the close operation. */
export async function tempFile(io: FileSystemAdapter, prefix: string): Promise<TemporaryFile> {
  const path = prefix + randomUUID();
  const handle = await io.promises.open(path, 'wx', 0o600);
  let cleanup: Promise<void> | undefined;

  /** Close before unlinking and tolerate a file the caller has already moved. */
  async function dispose() {
    try {
      const owner = await handle.stat({ bigint: true });
      const entry = await io.promises.lstat(path, { bigint: true }).catch(ignoreMissing);
      if (!sameFile(owner, entry)) return;
    }
    finally {
      await handle.close();
    }

    await io.promises.unlink(path).catch(ignoreMissing);
  }

  return Object.freeze<TemporaryFile>({
    path,
    /** Consume each source once at the current file position. */
    async write(data) {
      if (cleanup) throw closedFile(path);
      await handle.writeFile(writeSource(data));
    },
    /** Share one cleanup across repeated or concurrent disposal calls. */
    [Symbol.asyncDispose]() {
      cleanup ??= dispose();
      return cleanup;
    }
  });
}

/** Keep the blocking descriptor open across successive writes until disposal. */
export function tempFileSync(io: FileSystemAdapter, prefix: string): TemporaryFileSync {
  const path = prefix + randomUUID();
  const fd = io.fs.openSync(path, 'wx', 0o600);
  let closed = false;

  return Object.freeze<TemporaryFileSync>({
    path,
    /** Continue writing at the descriptor's current position. */
    write(data) {
      if (closed) throw closedFile(path);
      io.fs.writeFileSync(fd, data);
    },
    /** Close exactly once and remove only the original entry. */
    [Symbol.dispose]() {
      if (closed) return;
      closed = true;
      try {
        const owner = io.fs.fstatSync(fd, { bigint: true });
        const entry = ifPresentSync(() => io.fs.lstatSync(path, { bigint: true }));
        if (!sameFile(owner, entry)) return;
      }
      finally {
        io.fs.closeSync(fd);
      }

      ifPresentSync(() => io.fs.unlinkSync(path));
    }
  });
}
