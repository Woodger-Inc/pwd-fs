/**
 * Capture paths, options and bytes before inspecting the volume. Only the
 * recorder sees caller-owned objects. Applying a plan never runs user code again.
 */

import type { FileSystemAdapter } from '../adapters/adapter';
import { serialize } from '../operations/json';
import { checkRemoval } from '../operations/remove';
import type { Batch, WriteChunk } from '../types';
import { checkOverlap, targetIn } from './copy-paths';
import { resolvePath } from './paths';
import { isChunk } from './write-source';

type Transfer = {
  type: 'copyTo' | 'copyInto' | 'move';
  source: string;
  parents: boolean;
  overwrite: boolean;
  umask?: number;
};

export type Step = { path: string } & (
  | { type: 'mkdir'; umask?: number }
  | { type: 'write' | 'writeJson'; bytes: Buffer; parents: boolean; ifChanged: boolean; mode?: number }
  | Transfer
  | { type: 'remove'; recursive: boolean; force: boolean }
  | { type: 'emptyDir' }
);

export function recorder(io: FileSystemAdapter, pwd: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const steps: Step[] = [];
  let closed = false;
  const resolve = (file: string) => resolvePath(io, pwd, file);

  function add(step: Step) {
    if (closed) throw new TypeError('The batch callback has finished');
    signal?.throwIfAborted();
    steps.push(step);
  }

  function write(
    type: 'write' | 'writeJson',
    file: string,
    data: WriteChunk,
    options: NonNullable<Parameters<Batch['write']>[2]>
  ) {
    if (!isChunk(data)) throw new TypeError('Batch writes require a string or Uint8Array');
    if (('flag' in options && options.flag !== undefined && options.flag !== 'w')
      || ('atomic' in options && options.atomic === false)) {
      throw new TypeError('Batch writes require atomic replacement');
    }
    const { mode } = options;
    const parents = options.parents === true;
    const ifChanged = options.ifChanged === true;
    const encoding = type === 'write' ? options.encoding : 'utf8';
    const bytes = typeof data === 'string' ? Buffer.from(data, encoding) : Buffer.from(data);
    add({ type, path: resolve(file), bytes, parents, ifChanged, ...(mode !== undefined && { mode }) });
  }

  function transfer(
    type: Transfer['type'],
    source: string,
    dest: string,
    options: NonNullable<Parameters<Batch['copyTo']>[2]>
  ) {
    if ('filter' in options || 'exclude' in options
      || ('symlinks' in options && options.symlinks !== 'preserve')) {
      throw new TypeError('Batch copies preserve all entries and links');
    }
    const { umask } = options;
    const overwrite = options.overwrite === true;
    const parents = type !== 'copyInto' && options.parents === true;
    if (type === 'move') checkRemoval(pwd, source, false);
    checkOverlap(source, dest);
    checkRemoval(pwd, dest, false);
    add({ type, source, path: dest, parents, overwrite, ...(umask !== undefined && { umask }) });
  }

  const batch = Object.freeze<Batch>({
    mkdir(file = '.', { umask } = {}) {
      add({ type: 'mkdir', path: resolve(file), ...(umask !== undefined && { umask }) });
    },
    write(file, data, options = {}) {
      write('write', file, data, options);
    },
    writeJson(file, value, options = {}) {
      write('writeJson', file, serialize(value, options.spaces), options);
    },
    copyTo(source, destination, options = {}) {
      transfer('copyTo', resolve(source), resolve(destination), options);
    },
    copyInto(source, directory, options = {}) {
      const src = resolve(source);
      transfer('copyInto', src, targetIn(io, src, directory, resolve), options);
    },
    move(source, destination, options = {}) {
      transfer('move', resolve(source), resolve(destination), options);
    },
    remove(file, { recursive = false, force = false } = {}) {
      const target = resolve(file);
      checkRemoval(pwd, target, false);
      add({ type: 'remove', path: target, recursive: recursive === true, force: force === true });
    },
    emptyDir(file) {
      const target = resolve(file);
      checkRemoval(pwd, target, true);
      add({ type: 'emptyDir', path: target });
    }
  });

  return { batch, steps, close() { closed = true; } };
}
