/**
 * Check names without changing the tree or relying on the host to reproduce
 * another platform's filename rules. Each directory has its own name space.
 */

import path from 'node:path';
import type { FileSystemAdapter } from '../adapters/adapter';
import { traversalOptions } from '../internal/traversal';
import type { PortabilityIssue, ScanOptions } from '../types';
import { snapshot, snapshotSync } from './snapshot';

const reserved = /^(?:con|prn|aux|nul|(?:com|lpt)[1-9¹²³])(?:\.|$)/i;

/** Check sorted names so collision reports always identify the same first spelling. */
export function checkNames(entries: readonly { path: string }[]): readonly PortabilityIssue[] {
  const seen = new Map<string, string>();
  const issues: PortabilityIssue[] = [];
  for (const { path: file } of entries) {
    const name = path.basename(file);
    const key = path.join(path.dirname(file), name.toLowerCase());
    const previous = seen.get(key);
    if (previous) issues.push({ type: 'case-collision', path: file, conflictsWith: previous });
    else seen.set(key, file);

    if (reserved.test(name)) issues.push({ type: 'reserved-name', path: file });
    if (/[<>:"\\|?*]/.test(name) || [...name].some(c => c.charCodeAt(0) < 32)) {
      issues.push({ type: 'invalid-character', path: file });
    }
    if (name.endsWith('.')) issues.push({ type: 'trailing-dot', path: file });
    if (name.endsWith(' ')) issues.push({ type: 'trailing-space', path: file });
  }
  return issues;
}

/** Skip file contents even when callers share options with a hashed snapshot. */
function settings(options: ScanOptions) {
  return { ...traversalOptions(options), ...(options.exclude && { exclude: options.exclude }) };
}

/** Inspect a directory tree and report each problematic name relative to the root. */
export async function checkPortability(
  io: FileSystemAdapter,
  root: string,
  options: ScanOptions = {}
) {
  return checkNames((await snapshot(io, root, settings(options))).entries);
}

/** Run the same host-independent name checks on a blocking scan. */
export function checkPortabilitySync(
  io: FileSystemAdapter,
  root: string,
  options: ScanOptions = {}
) {
  return checkNames(snapshotSync(io, root, settings(options)).entries);
}
