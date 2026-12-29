/**
 * Builds the blocking API for one absolute working directory. Calls resolve paths
 * and check cancellation on the calling thread. Shared operation modules implement
 * the same copy, removal and write policies as the asynchronous context.
 */

import path from 'node:path';
import { bindResolver, type FileSystemAdapter } from './adapters/adapter';
import { targetIn } from './internal/copy-paths';
import { ifPresentSync, isMissing, temporaryPrefix } from './internal/paths';
import { appendOptions, jsonWriteOptions } from './internal/write-options';
import { accessMode } from './operations/access';
import { batchSync } from './operations/batch';
import { equalsSync, hashSync, readRangeSync } from './operations/content';
import { copySync } from './operations/copy';
import { planDeduplicationSync } from './operations/deduplication';
import { directorySizeSync } from './operations/directory-scan';
import { findDuplicatesSync } from './operations/find-duplicates';
import { findUpSync } from './operations/find-up';
import { globSync } from './operations/glob';
import { jsonReaderSync, serialize } from './operations/json';
import { withLockSync } from './operations/lock';
import { mkdirSync } from './operations/mkdir';
import { moveSync } from './operations/move';
import { chmodSync, chownSync, lchownSync } from './operations/permissions';
import { bufferOptions, readLinesSync, textOptions } from './operations/read';
import { jsonLinesReaderSync } from './operations/read-json-lines';
import { removeSync } from './operations/remove';
import { symlinkSync } from './operations/symlink';
import { tempFileSync } from './operations/temp-file';
import { touchSync } from './operations/touch';
import { updateJsonSync, updateSync } from './operations/update';
import { walkSync } from './operations/walk';
import { writeSync } from './operations/write';
import { writeJsonLinesSync } from './operations/write-json-lines';
import { manifestSync, verifySync } from './operations/manifest';
import { diff, snapshotSync } from './operations/snapshot';
import { planChangesSync, syncToSync } from './operations/sync';
import { checkPortabilitySync } from './operations/portability';
import type { FileSystemSync, ReadOptions, TemporaryFileSystemSync } from './types';

/** Capture an absolute base for blocking calls without changing the process working directory. */
export function createSync(io: FileSystemAdapter, pwd: string): FileSystemSync {
  const fs = io.fs;

  /** Resolve against the captured directory, even if the process changes its working directory. */
  const resolve = bindResolver(io, file => path.resolve(pwd, file));

  /** Translate only a missing target into undefined, following the final link. */
  function statIfExists(file: string) {
    const resolved = resolve(file);
    return ifPresentSync(() => fs.statSync(resolved));
  }

  /** Apply text defaults before reading the whole file relative to the working directory. */
  function read(file: string, options?: BufferEncoding | ReadOptions) {
    const settings = textOptions(options);
    settings.signal?.throwIfAborted();

    return fs.readFileSync(resolve(file), settings);
  }

  /** Keep empty text distinct from a missing path when supplying optional readers. */
  function readIfExists(file: string, options?: BufferEncoding | ReadOptions) {
    const settings = textOptions(options);
    settings.signal?.throwIfAborted();

    const resolved = resolve(file);
    return ifPresentSync(() => fs.readFileSync(resolved, settings));
  }

  /** Default to text names and list the working directory when no path is supplied. */
  function readdir(dir?: string, options?: { encoding?: BufferEncoding }): string[];
  /** Preserve filenames as raw bytes when the caller explicitly requests null encoding. */
  function readdir(dir: string, options: { encoding: null }): Buffer[];
  /** Translate the public null encoding into the native buffer option. */
  function readdir(
    dir = '.',
    { encoding = 'utf8' }: { encoding?: BufferEncoding | null } = {}
  ): string[] | Buffer[] {
    return encoding === null
      ? fs.readdirSync(resolve(dir), { encoding: 'buffer' })
      : fs.readdirSync(resolve(dir), { encoding });
  }

  const files: FileSystemSync = Object.freeze<FileSystemSync>({
    pwd,
    resolve,
    /** Derive an independent context without creating its directory. */
    at: dir => createSync(io, resolve(dir)),
    /** Expose cleanup only on the newly allocated directory context. */
    tempDir(prefix) {
      const dir = fs.mkdtempDisposableSync(temporaryPrefix(pwd, prefix));

      return Object.freeze<TemporaryFileSystemSync>({
        ...createSync(io, dir.path),
        /** Remove this temporary directory and its contents on scope exit. */
        [Symbol.dispose]: () => dir.remove()
      });
    },
    /** Allocate a disposable file directly in the working directory. */
    tempFile: prefix => tempFileSync(io, temporaryPrefix(pwd, prefix, 'file')),
    /** Capture stable path order independently of native readdir order. */
    snapshot: (dir = '.', options) => snapshotSync(io, resolve(dir), options),
    diff,
    /** Produce the same manifest on both interfaces. */
    manifest: (dir = '.', options) => manifestSync(io, resolve(dir), options),
    /** Validate the manifest before reading the selected root. */
    verify: (expected, dir = '.', options) => verifySync(io, expected, resolve(dir), options),
    /** Bind both endpoints to a blocking synchronization preview. */
    planChanges: (dest, options) => planChangesSync(io, pwd, dest, options),
    /** Apply the blocking directory synchronization immediately. */
    syncTo: (dest, options) => syncToSync(io, pwd, dest, options),
    /** Preview related operations against this context and its storage. */
    batch: (build, options) => batchSync(io, files, build, options),
    /** Check names without changing files or following links. */
    checkPortability: (dir = '.', options) => checkPortabilitySync(io, resolve(dir), options),
    /** Search the context and its ancestors for a project marker. */
    findUp: (name, options) => findUpSync(io, pwd, name, options),
    /** Inspect the filesystem containing this directory or a selected path. */
    statfs: (file = '.') => fs.statfsSync(resolve(file)),
    /** Keep both hard link endpoints relative to this context. */
    link: (file, link) => fs.linkSync(resolve(file), resolve(link)),
    /** Set the byte length through the native path operation. */
    truncate: (file, length) => fs.truncateSync(resolve(file), length),
    /** Apply both timestamps to the resolved path. */
    utimes: (file, atime, mtime) => fs.utimesSync(resolve(file), atime, mtime),
    /** Set timestamps without following the final link. */
    lutimes: (file, atime, mtime) => fs.lutimesSync(resolve(file), atime, mtime),
    /** Distinguish a missing target from an access failure. */
    exists(file) {
      try {
        fs.accessSync(resolve(file));
        return true;
      }
      catch (reason) {
        if (isMissing(reason)) return false;
        throw reason;
      }
    },
    /** Check one requested capability and propagate errors from the OS. */
    access: (file, mode) => fs.accessSync(resolve(file), accessMode(mode)),
    /** Resolve the target of the final link for metadata queries. */
    stat: file => fs.statSync(resolve(file)),
    statIfExists,
    /** Read the byte length of the target. */
    size: file => fs.statSync(resolve(file)).size,
    /** Measure regular files without opening their contents. */
    directorySize: (dir = '.', options) => directorySizeSync(io, resolve(dir), options),
    /** Keep reported paths relative to the calling context. */
    findDuplicates: (dir = '.', options) => findDuplicatesSync(io, pwd, resolve(dir), options),
    /** Bind the preview to this volume and the original working directory. */
    planDeduplication: (dir, options) => planDeduplicationSync(io, pwd, resolve(dir), options),
    /** Keep full precision for device and inode numbers. */
    sameFile(left, right) {
      const a = ifPresentSync(() => fs.statSync(resolve(left), { bigint: true }));
      const b = ifPresentSync(() => fs.statSync(resolve(right), { bigint: true }));
      return !!a && !!b && a.dev === b.dev && a.ino === b.ino;
    },
    /** Report false for a missing target while propagating permission errors. */
    isFile: file => statIfExists(file)?.isFile() ?? false,
    /** Classify a followed target even when the last component is a link. */
    isDirectory: file => statIfExists(file)?.isDirectory() ?? false,
    /** Inspect the last entry even when a link target is missing. */
    lstat: file => fs.lstatSync(resolve(file)),
    /** Inspect an optional entry without following it. */
    lstatIfExists: file => ifPresentSync(() => fs.lstatSync(resolve(file))),
    /** Include links with missing targets. */
    isSymlink: file => files.lstatIfExists(file)?.isSymbolicLink() ?? false,
    read,
    /** Let the iterator open and close the file as the caller consumes lines. */
    readLines: (file, options) => readLinesSync(io, resolve(file), options),
    readIfExists,
    /** Force a binary result regardless of text defaults. */
    readBuffer(file, options) {
      const settings = bufferOptions(options);
      settings.signal?.throwIfAborted();
      return fs.readFileSync(resolve(file), settings);
    },
    /** Keep cancellation distinct from a missing file. */
    readBufferIfExists(file, options) {
      const settings = bufferOptions(options);
      settings.signal?.throwIfAborted();
      return ifPresentSync(() => fs.readFileSync(resolve(file), settings));
    },
    /** Read only the requested bytes. */
    readRange: (file, options) => readRangeSync(io, resolve(file), options),
    /** Hash the bytes of the resolved file without decoding its contents. */
    hash: (file, options) => hashSync(io, resolve(file), options),
    /** Resolve both files against this working directory. */
    equals: (left, right, options) => equalsSync(io, resolve(left), resolve(right), options),
    /** Pass the final path to the writer so temporary files share its parent. */
    write: (file, data, options) => writeSync(io, resolve(file), data, options),
    /** Reuse the writer with the append flag fixed. */
    append: (file, data, options) => writeSync(io, resolve(file), data, appendOptions(options)),
    /** Update timestamps without truncating the file. */
    touch: (file, options) => touchSync(io, resolve(file), options),
    /** Compete for the same lock as async callers without waiting on their callbacks. */
    withLock: (file, action, options) => withLockSync(io, resolve(file), action, options),
    /** Check for a pending update before reading the resolved file. */
    update: (file, transform, options) => updateSync(io, resolve(file), transform, options),
    readJson: jsonReaderSync(read),
    readJsonIfExists: jsonReaderSync(readIfExists),
    /** Serialize before the writer can create parents or replace an existing file. */
    writeJson(file, value, options = {}) {
      const settings = jsonWriteOptions(options);
      return writeSync(io, resolve(file), serialize(value, options.spaces), settings);
    },
    /** Keep decoding and replacement in the same synchronous operation. */
    updateJson(file, decode, transform, options) {
      return updateJsonSync(io, resolve(file), decode, transform, options);
    },
    readJsonLines: jsonLinesReaderSync(io, resolve),
    /** Stream compact JSON records through the file writer. */
    writeJsonLines(file, records, options) {
      return writeJsonLinesSync(io, resolve(file), records, options);
    },
    /** Insert a missing separator before the first new record. */
    appendJsonLines(file, records, options) {
      return writeJsonLinesSync(io, resolve(file), records, options, true);
    },
    /** Leave directory handle lifetime to the caller. */
    opendir: (dir = '.', options) => fs.opendirSync(resolve(dir), options),
    readdir,
    /** Keep the iteration root separate from the base for returned paths. */
    walk: (dir = '.', options) => walkSync(io, pwd, resolve(dir), options),
    /** Keep patterns relative to pwd so wildcards reach the native glob engine unchanged. */
    glob: (pattern, options) => globSync(io, pwd, pattern, options),
    /** Create the context directory itself when no subpath is provided. */
    mkdir: (dir = '.', options) => mkdirSync(io, resolve(dir), options),
    /** Require an existing directory and keep the source basename in the destination context. */
    copyInto(source, directory, options) {
      const src = resolve(source);

      copySync(io, pwd, src, targetIn(io, src, directory, resolve), options);
    },
    /** Treat the second path as the exact destination of the copied entry. */
    copyTo(source, dest, options) {
      copySync(io, pwd, resolve(source), resolve(dest), options, options?.parents);
    },
    /** Preserve the source until a cross-device copy has been published. */
    move: (source, dest, options) => moveSync(io, pwd, resolve(source), resolve(dest), options),
    /** Resolve both endpoints against the same directory and retain native rename semantics. */
    rename: (source, dest) => fs.renameSync(resolve(source), resolve(dest)),
    /** Supply the working directory separately so removal can protect it and its ancestors. */
    remove: (file, options) => removeSync(io, pwd, resolve(file), options),
    /** Request recursive removal of the contents while retaining the named directory. */
    emptyDir: (dir, options) => removeSync(io, pwd, resolve(dir), options, true),
    /** Apply permissions to a single resolved path unless recursion is requested. */
    chmod: (file, mode, options) => chmodSync(io, resolve(file), mode, options),
    /** Keep omitted user and group IDs available for per-entry resolution. */
    chown: (file, options) => chownSync(io, resolve(file), options),
    /** Preserve unspecified IDs on the named entry. */
    lchown: (file, options) => lchownSync(io, resolve(file), options),
    /** Resolve the target from pwd even when the link lives in a subdirectory. */
    symlink: (target, link) => symlinkSync(io, resolve(target), resolve(link)),
    /** Return the stored link text even if it is relative or dangling. */
    readlink: (link, { encoding } = {}) => fs.readlinkSync(resolve(link), { encoding }),
    /** Resolve existing filesystem aliases after applying the lexical base path. */
    realpath: (file, { encoding } = {}) => fs.realpathSync(resolve(file), { encoding })
  });
  return files;
}
