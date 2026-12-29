/**
 * Copy one regular file through the write machinery. The source descriptor
 * determines the mode and closes before the destination can be published.
 */

import type fs from 'node:fs';
import type { FileSystemAdapter } from '../adapters/adapter';
import { atomicTargetMode, atomicWrite, atomicWriteSync } from '../internal/atomic-write';
import { requireRegularFile, type CopyPlan } from '../internal/copy-plan';
import { finishWrite, finishWriteSync } from '../internal/finish-write';
import { openSync } from '../internal/open-sync';
import { ifPresentSync, ignoreMissing } from '../internal/paths';
import { readBlock } from '../internal/read-block';
import type { Entry } from '../internal/traversal';
import { writeAndClose, writeAndCloseSync } from '../internal/write-handle';
import type { OutputOptions } from '../internal/write-options';
import { copyBlocksSync, copyMode } from './copy-entry';
import { checkRemoval, remove, removeSync } from './remove';

/** Copies take permissions from the source even when replacing an existing file. */
function outputOptions(plan: CopyPlan, entry: Entry, opened: fs.Stats) {
  const { src, atomic, durable, tree, replacement, umask } = plan;
  requireRegularFile(src, opened);
  const mode = process.platform === 'win32'
    ? 0o666 & ~(umask ?? 0)
    : copyMode(entry, umask) & opened.mode;
  const output: OutputOptions = {
    native: { mode, signal: tree.signal, flag: atomic && replacement ? 'w' : 'wx', encoding: undefined },
    atomic, durable, firstCreated: undefined
  };
  // Leave the process mask in effect unless the caller specified a copy mask.
  return { output, finalMode: umask === undefined ? undefined : mode };
}

/** Stream into an exclusive sibling or directly into a newly created durable file. */
export async function copyRegularFile(io: FileSystemAdapter, pwd: string, entry: Entry, plan: CopyPlan) {
  const { src, dest, tree: { signal }, atomic, replacement, parents, parent } = plan;
  if (atomic) {
    if (replacement) checkRemoval(pwd, dest, false);
    const target = await io.promises.lstat(dest).catch(ignoreMissing);
    atomicTargetMode(dest, target, replacement ? 'w' : 'wx');
    signal?.throwIfAborted();
  }

  await using input = new AsyncDisposableStack();
  const source = input.use(await io.promises.open(src, 'r'));
  const { output, finalMode } = outputOptions(plan, entry, await source.stat());
  signal?.throwIfAborted();
  if (!atomic && replacement) {
    await remove(io, pwd, dest, replacement);
    signal?.throwIfAborted();
  }
  if (parents) output.firstCreated = await io.promises.mkdir(parent, { recursive: true });
  signal?.throwIfAborted();

  async function* chunks() {
    const buffer = Buffer.allocUnsafe(64 * 1024);
    for (;;) {
      const block = await readBlock(source, buffer, signal);
      if (block.length) yield block;
      if (block.length < buffer.length) break;
    }
    await input.disposeAsync();
  }

  if (atomic) {
    await atomicWrite(io, dest, chunks(), finalMode, output);
    return;
  }
  const handle = await io.promises.open(dest, 'wx', output.native.mode);
  await writeAndClose(dest, handle, chunks(), finalMode, output);
  await finishWrite(io, dest, output, 'written');
}

/** Keep blocking transfers bounded and retain exclusive creation after any direct removal. */
export function copyRegularFileSync(io: FileSystemAdapter, pwd: string, entry: Entry, plan: CopyPlan) {
  const { src, dest, tree: { signal }, atomic, replacement, parents, parent } = plan;
  if (atomic) {
    if (replacement) checkRemoval(pwd, dest, false);
    const target = ifPresentSync(() => io.fs.lstatSync(dest));
    atomicTargetMode(dest, target, replacement ? 'w' : 'wx');
  }

  using input = new DisposableStack();
  const source = input.use(openSync(io, src, 'r'));
  const { output, finalMode } = outputOptions(plan, entry, io.fs.fstatSync(source.fd));
  signal?.throwIfAborted();
  if (!atomic && replacement) removeSync(io, pwd, dest, replacement);
  if (parents) output.firstCreated = io.fs.mkdirSync(parent, { recursive: true });
  signal?.throwIfAborted();

  function writeTo(fd: number) {
    copyBlocksSync(io, source.fd, fd, signal);
    input.dispose();
  }

  if (atomic) {
    atomicWriteSync(io, dest, writeTo, finalMode, output);
    return;
  }
  const fd = io.fs.openSync(dest, 'wx', output.native.mode);
  writeAndCloseSync(io, dest, fd, writeTo, finalMode, output);
  finishWriteSync(io, dest, output, 'written');
}
