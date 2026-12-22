/**
 * Produce a versioned content manifest and compare it with an independently
 * scanned tree. Paths from input JSON are data only and never drive lookups.
 */

import path from 'node:path';
import type { FileSystemAdapter } from '../adapters/adapter';
import { traversalOptions } from '../internal/traversal';
import type { DirectorySnapshot, Manifest, ManifestEntry, ScanOptions, VerificationResult } from '../types';
import { comparePaths, snapshot, snapshotSync } from './snapshot';

/** Normalize only path separators. Link text must survive unchanged. */
function serialize(tree: DirectorySnapshot): Manifest {
  const entries = tree.entries.map((entry): ManifestEntry => {
    const name = entry.path.split(path.sep).join('/');
    switch (entry.type) {
      case 'directory': return { path: name, type: entry.type };
      case 'symlink': return { path: name, type: entry.type, target: entry.target };
      case 'file':
        if (!entry.hash) throw new TypeError('Manifest requires content hashes');
        return { path: name, type: entry.type, size: entry.size, hash: entry.hash };
      case 'other':
        throw Object.assign(new Error('Unsupported manifest entry: ' + name), {
          code: 'ENOTSUP', path: entry.path
        });
    }
  });
  return { version: 1, algorithm: 'sha256', entries: entries.sort(comparePaths) };
}

/** Always compute hashes, even if a shared options object contains hash: false. */
function settings(options: ScanOptions) {
  return { ...traversalOptions(options), hash: true, ...(options.exclude && { exclude: options.exclude }) };
}

export async function manifest(io: FileSystemAdapter, root: string, options: ScanOptions = {}) {
  return serialize(await snapshot(io, root, settings(options)));
}

export function manifestSync(io: FileSystemAdapter, root: string, options: ScanOptions = {}) {
  return serialize(snapshotSync(io, root, settings(options)));
}

/** Accept only unambiguous relative names and supported version-one records. */
function parseEntry(value: unknown): ManifestEntry {
  if (value && typeof value === 'object' && 'path' in value && 'type' in value) {
    const { path, type } = value;
    if (typeof path === 'string' && !path.includes('\0')
      && path.split('/').every(s => s && s !== '.' && s !== '..')) {
      if (type === 'directory') return { path, type };
      if (type === 'symlink' && 'target' in value && typeof value.target === 'string') {
        return { path, type, target: value.target };
      }
      if (type === 'file' && 'size' in value && typeof value.size === 'number'
        && Number.isSafeInteger(value.size) && value.size >= 0 && 'hash' in value
        && typeof value.hash === 'string' && /^[0-9a-f]{64}$/.test(value.hash)) {
        return { path, type, size: value.size, hash: value.hash };
      }
    }
  }
  throw new TypeError('Invalid manifest entry');
}

/** Copy and validate the expected entries before starting the scan. */
function expected(value: unknown) {
  if (!value || typeof value !== 'object' || !('version' in value) || value.version !== 1
    || !('algorithm' in value) || value.algorithm !== 'sha256'
    || !('entries' in value) || !Array.isArray(value.entries)) {
    throw new TypeError('Invalid manifest or unsupported version');
  }
  const entries = new Map<string, ManifestEntry>();
  for (const item of value.entries) {
    const entry = parseEntry(item);
    if (entries.has(entry.path)) throw new TypeError('Duplicate manifest path: ' + entry.path);
    entries.set(entry.path, entry);
  }
  return entries;
}

/** Report structural and content differences separately from I/O and validation errors. */
function compare(entries: Map<string, ManifestEntry>, actual: Manifest): VerificationResult {
  const unexpected: string[] = [];
  const modified: string[] = [];
  for (const entry of actual.entries) {
    const old = entries.get(entry.path);
    if (!old) unexpected.push(entry.path);
    else if (old.type !== entry.type
      || (old.type === 'file' && entry.type === 'file' && (old.hash !== entry.hash || old.size !== entry.size))
      || (old.type === 'symlink' && entry.type === 'symlink' && old.target !== entry.target)) {
      modified.push(entry.path);
    }
    entries.delete(entry.path);
  }
  const missing = [...entries.keys()].sort();
  return { valid: !missing.length && !unexpected.length && !modified.length, missing, unexpected, modified };
}

export async function verify(
  io: FileSystemAdapter,
  value: unknown,
  root: string,
  options?: ScanOptions
) {
  return compare(expected(value), await manifest(io, root, options));
}

export function verifySync(
  io: FileSystemAdapter,
  value: unknown,
  root: string,
  options?: ScanOptions
) {
  return compare(expected(value), manifestSync(io, root, options));
}
