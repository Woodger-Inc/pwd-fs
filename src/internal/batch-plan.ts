/**
 * Project each recorded operation onto the previous step's view of the tree.
 * Keep the inputs of effective steps for rechecking during application.
 */

import { createHash } from 'node:crypto';
import path from 'node:path';
import type { BatchChange, BatchOptions } from '../types';
import { scopeOf, type Scope, type Tree } from './batch-state';
import type { Step } from './batch-steps';
import { checkOverlap } from './copy-paths';
import { contains } from './paths';

function conflict(code: string, file: string): never {
  throw Object.assign(new Error(code + ' in batch at ' + file), { code, path: file });
}

/** Save only the parents and entries that the next operation will read or change. */
function select(tree: Tree, scope: Scope) {
  const selected: Tree = new Map();
  for (const [file, kind] of scope) {
    const item = tree.get(file);
    if (!item) continue;
    if (kind === 'parent' && item.type !== 'directory') {
      conflict(item.type === 'symlink' ? 'ENOTSUP' : 'ENOTDIR', file);
    }
    selected.set(file, item);
    if (kind === 'tree' && item.type === 'directory') {
      for (const [name, child] of tree) {
        if (contains(file, name)) selected.set(name, child);
      }
    }
  }
  return selected;
}

/** Remove only entries in the selected subtree, never link targets. */
function clear(tree: Tree, before: Tree, file: string, keep = false) {
  for (const name of before.keys()) {
    if (contains(file, name) && (!keep || name !== file)) tree.delete(name);
  }
}

function hasChildren(entries: Tree, file: string) {
  for (const name of entries.keys()) {
    if (name !== file && contains(file, name)) return true;
  }
  return false;
}

function project(tree: Tree, before: Tree, step: Step): BatchChange['effect'] | undefined {
  const file = step.path;
  const old = before.get(file);

  if (step.type === 'remove' || step.type === 'emptyDir') {
    if (!old) {
      if (step.type === 'remove' && step.force) return;
      conflict('ENOENT', file);
    }
    const empty = step.type === 'emptyDir';
    if (empty && old.type !== 'directory') conflict('ENOTDIR', file);
    const children = hasChildren(before, file);
    if (empty && !children) return;
    if (!empty && !step.recursive && children) conflict('ENOTEMPTY', file);
    clear(tree, before, file, empty);
    return empty ? 'empty' : 'remove';
  }

  if ('source' in step) {
    const source = before.get(step.source);
    if (!source) conflict('ENOENT', step.source);
    if (old && step.overwrite && source.type === 'symlink') {
      checkOverlap(path.resolve(path.dirname(step.source), source.target), file);
    }
  }
  if ('bytes' in step && old && old.type !== 'file') conflict('ERR_FS_ATOMIC_TARGET', file);
  if (step.type === 'mkdir' && old) {
    if (old.type === 'directory') return;
    conflict('EEXIST', file);
  }

  // Missing parent directories are part of the operation that creates them.
  let dir = path.dirname(file);
  while (!old && !tree.has(dir) && dir !== path.dirname(dir)) {
    if (step.type !== 'mkdir' && !step.parents) conflict('ENOENT', dir);
    tree.set(dir, { type: 'directory' });
    dir = path.dirname(dir);
  }

  if (step.type === 'mkdir') {
    tree.set(file, { type: 'directory' });
  }
  else if ('bytes' in step) {
    const hash = createHash('sha256').update(step.bytes).digest('hex');
    if (step.ifChanged && old?.type === 'file' && old.hash === hash) return;
    tree.set(file, { type: 'file', hash });
  }
  else {
    if (old && !step.overwrite) conflict('EEXIST', file);
    if (old && step.type === 'move') {
      const directory = before.get(step.source)?.type === 'directory';
      if (directory && old.type !== 'directory') conflict('ENOTDIR', file);
      if (!directory && old.type === 'directory') conflict('EISDIR', file);
      if (hasChildren(before, file)) conflict('ENOTEMPTY', file);
    }
    if (old) clear(tree, before, file);
    for (const [name, item] of before) {
      if (!contains(step.source, name)) continue;
      if (item.type === 'other') conflict('ENOTSUP', name);
      tree.set(path.join(file, path.relative(step.source, name)), item);
      if (step.type === 'move') tree.delete(name);
    }
  }
  return old ? 'replace' : 'create';
}

/** Preserve callback order and original indices even when the preview skips a no-op. */
export function preview(pwd: string, initial: Tree, steps: readonly Step[], options: BatchOptions) {
  const tree = new Map(initial);
  const pending = [];
  const relative = (file: string) => path.relative(pwd, file) || '.';

  for (const [index, step] of steps.entries()) {
    options.signal?.throwIfAborted();
    const scope = scopeOf(pwd, [step]);
    const before = select(tree, scope);
    const effect = project(tree, before, step);
    if (!effect) continue;
    const change: BatchChange = Object.freeze({
      index, type: step.type, effect, path: relative(step.path),
      ...('source' in step && { source: relative(step.source) })
    });
    pending.push({ step, scope, before, change });
  }

  const changes = Object.freeze(pending.map(item => item.change));
  return { pending, changes };
}
