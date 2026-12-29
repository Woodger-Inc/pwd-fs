/**
 * Binds the asynchronous API and its sync companion to a fixed working directory.
 * The context resolves user paths and owns temporary directories. Operation modules
 * handle traversal, replacement and other filesystem effects.
 */

import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bindResolver, type FileSystemAdapter } from './adapters/adapter';
import { nodeAdapter } from './adapters/node';
import { restrict, restrictedMode } from './adapters/restricted';
import { createSync } from './file-system-sync';
import { targetIn } from './internal/copy-paths';
import { ignoreMissing, isMissing, temporaryPrefix } from './internal/paths';
import { appendOptions, jsonWriteOptions } from './internal/write-options';
import { withWriteSource } from './internal/write-source';
import { accessMode } from './operations/access';
import { batch } from './operations/batch';
import { equals, hash, readRange } from './operations/content';
import { copy } from './operations/copy';
import { planDeduplication } from './operations/deduplication';
import { directorySize } from './operations/directory-scan';
import { findDuplicates } from './operations/find-duplicates';
import { findUp } from './operations/find-up';
import { glob } from './operations/glob';
import { jsonReader, serialize } from './operations/json';
import { withLock } from './operations/lock';
import { mkdir } from './operations/mkdir';
import { move } from './operations/move';
import { chmod, chown, lchown } from './operations/permissions';
import { bufferOptions, openBlob, readLines, textOptions } from './operations/read';
import { jsonLinesReader } from './operations/read-json-lines';
import { remove } from './operations/remove';
import { createReadStream, createWriteStream } from './operations/streams';
import { symlink } from './operations/symlink';
import { jsonTailReader, tail } from './operations/tail';
import { tempFile } from './operations/temp-file';
import { touch } from './operations/touch';
import { update, updateJson } from './operations/update';
import { walk } from './operations/walk';
import { write } from './operations/write';
import { writeJsonLines } from './operations/write-json-lines';
import { manifest, verify } from './operations/manifest';
import { diff, snapshot } from './operations/snapshot';
import { planChanges, syncTo } from './operations/sync';
import { watch } from './operations/watch';
import { watchChanges } from './operations/watch-changes';
import { checkPortability } from './operations/portability';
import type { FileSystem, FileSystemOptions, LockOptions, ReadOptions, TemporaryFileSystem } from './types';

/**
 * Create a unique directory in the system temporary directory.
 * @param prefix A single name fragment. Defaults to `'pwd-fs-'`.
 * @param options Restrict the context to the newly allocated directory.
 * @example
 * await using files = await createTempFs();
 * await files.write('data.txt', 'temporary');
 */
export async function createTempFs(
  prefix?: string, options?: FileSystemOptions
): Promise<TemporaryFileSystem> {
  return temporaryContext(nodeAdapter, path.resolve(tmpdir()), prefix, restrictedMode(options));
}

/** A factory can establish a new root. Child directories inherit their parent's adapter. */
async function temporaryContext(
  io: FileSystemAdapter, pwd: string, prefix?: string, restricted = false
): Promise<TemporaryFileSystem> {
  const dir = await io.promises.mkdtempDisposable(temporaryPrefix(pwd, prefix));
  return Object.freeze<TemporaryFileSystem>({
    ...createContext(restricted ? restrict(io, dir.path) : io, dir.path),
    [Symbol.asyncDispose]: () => dir.remove()
  });
}

/**
 * Create an immutable working directory context without reading or creating the directory.
 * Relative paths resolve against the captured base. By default absolute paths and `..` can leave it.
 *
 * @param directory A path string or a file: URL for the working directory.
 * Defaults to `process.cwd()` when called.
 * @param options Set restricted to keep paths inside the initial directory.
 * @returns A context with asynchronous I/O and a `sync` view for blocking operations.
 * @example
 * const project = createFs('./project');
 * const output = project.at('dist');
 * output.sync.mkdir();
 */
export function createFs(directory: string | URL = process.cwd(), options?: FileSystemOptions): FileSystem {
  const pwd = path.resolve(typeof directory === 'string' ? directory : fileURLToPath(directory));
  return createContext(restrictedMode(options) ? restrict(nodeAdapter, pwd) : nodeAdapter, pwd);
}

/** Bind both interfaces and all derived contexts to the same storage instance. */
export function createContext(io: FileSystemAdapter, pwd: string): FileSystem {
  const fs = io.promises;

  /** Resolve against the captured directory, even if the process changes its working directory. */
  const resolve = bindResolver(io, pwd);

  /** Translate only a missing target into undefined, following the final link. */
  async function statIfExists(file: string) {
    return fs.stat(resolve(file)).catch(ignoreMissing);
  }

  /** Apply text defaults before reading the whole file relative to the working directory. */
  async function read(file: string, options?: BufferEncoding | ReadOptions) {
    return fs.readFile(resolve(file), textOptions(options));
  }

  /** Keep empty text distinct from a missing path when supplying optional readers. */
  async function readIfExists(file: string, options?: BufferEncoding | ReadOptions) {
    return fs.readFile(resolve(file), textOptions(options)).catch(ignoreMissing);
  }

  /** Default to text names and list the working directory when no path is supplied. */
  function readdir(dir?: string, options?: { encoding?: BufferEncoding }): Promise<string[]>;
  /** Preserve filenames as raw bytes when the caller explicitly requests null encoding. */
  function readdir(dir: string, options: { encoding: null }): Promise<Buffer[]>;
  /** Translate the public null encoding into the native buffer option. */
  async function readdir(
    dir = '.',
    { encoding = 'utf8' }: { encoding?: BufferEncoding | null } = {}
  ): Promise<string[] | Buffer[]> {
    return encoding === null
      ? fs.readdir(resolve(dir), { encoding: 'buffer' })
      : fs.readdir(resolve(dir), { encoding });
  }

  const files: FileSystem = Object.freeze<FileSystem>({
    pwd,
    ...(io.boundary && { root: io.boundary.root }),
    resolve,
    sync: createSync(io, pwd),
    /** Derive an independent context without creating its directory. */
    at: dir => createContext(io, resolve(dir)),
    /** Expose cleanup only on the newly allocated directory context. */
    tempDir: prefix => temporaryContext(io, pwd, prefix),
    /** Allocate a disposable file directly in the working directory. */
    async tempFile(prefix) {
      return tempFile(io, temporaryPrefix(pwd, prefix, 'file'));
    },
    /** Resolve the starting directory while keeping listing paths relative to it. */
    async snapshot(dir = '.', options) {
      return snapshot(io, resolve(dir), options);
    },
    diff,
    /** Produce a content listing without timestamps or root path. */
    async manifest(dir = '.', options) {
      return manifest(io, resolve(dir), options);
    },
    /** Scan a caller-selected directory independently of the input manifest. */
    async verify(expected, dir = '.', options) {
      return verify(io, expected, resolve(dir), options);
    },
    /** Bind both endpoints and capture a one-use preview. */
    planChanges: (dest, options) => planChanges(io, pwd, dest, options),
    /** Apply changes immediately without retaining a deferred preview. */
    syncTo: (dest, options) => syncTo(io, pwd, dest, options),
    /** Preview related operations against this context and its storage. */
    batch: (build, options) => batch(io, files, build, options),
    /** Register the watcher on first iteration and report paths relative to pwd. */
    watch: (dir = '.', options) => watch(io, pwd, resolve(dir), options),
    /** Compare successive listings within the same directory context. */
    watchChanges: (dir = '.', options) => watchChanges(io, pwd, resolve(dir), options),
    /** Scan names using the selected directory as the base for issue paths. */
    async checkPortability(dir = '.', options) {
      return checkPortability(io, resolve(dir), options);
    },
    /** Search the context and its ancestors for a project marker. */
    findUp: (name, options) => findUp(io, pwd, name, options),
    /** Inspect the filesystem containing this directory or a selected path. */
    async statfs(file = '.') {
      return fs.statfs(resolve(file));
    },
    /** Keep both hard link endpoints relative to this context. */
    async link(file, link) {
      await fs.link(resolve(file), resolve(link));
    },
    /** Set the byte length through the native path operation. */
    async truncate(file, length) {
      await fs.truncate(resolve(file), length);
    },
    /** Apply both timestamps to the resolved path. */
    async utimes(file, atime, mtime) {
      await fs.utimes(resolve(file), atime, mtime);
    },
    /** Set timestamps without following the final link. */
    async lutimes(file, atime, mtime) {
      await fs.lutimes(resolve(file), atime, mtime);
    },
    /** Distinguish a missing target from an access failure. */
    async exists(file) {
      try {
        await fs.access(resolve(file));
        return true;
      }
      catch (reason) {
        if (isMissing(reason)) return false;
        throw reason;
      }
    },
    /** Check one requested capability and propagate errors from the OS. */
    async access(file, mode) {
      await fs.access(resolve(file), accessMode(mode));
    },
    /** Resolve the target of the final link for metadata queries. */
    async stat(file) {
      return fs.stat(resolve(file));
    },
    statIfExists,
    /** Read the byte length of the target. */
    async size(file) {
      return (await fs.stat(resolve(file))).size;
    },
    /** Measure regular files without opening their contents. */
    async directorySize(dir = '.', options) {
      return directorySize(io, resolve(dir), options);
    },
    /** Keep reported paths relative to the calling context. */
    async findDuplicates(dir = '.', options) {
      return findDuplicates(io, pwd, resolve(dir), options);
    },
    /** Bind the preview to this volume and the original working directory. */
    async planDeduplication(dir, options) {
      return planDeduplication(io, pwd, resolve(dir), options);
    },
    /** Keep full precision for device and inode numbers. */
    async sameFile(left, right) {
      const [a, b] = await Promise.all([
        fs.stat(resolve(left), { bigint: true }).catch(ignoreMissing),
        fs.stat(resolve(right), { bigint: true }).catch(ignoreMissing)
      ]);
      return !!a && !!b && a.dev === b.dev && a.ino === b.ino;
    },
    /** Report false for a missing target while propagating permission errors. */
    async isFile(file) {
      return (await statIfExists(file))?.isFile() ?? false;
    },
    /** Classify a followed target even when the last component is a link. */
    async isDirectory(file) {
      return (await statIfExists(file))?.isDirectory() ?? false;
    },
    /** Inspect the last entry even when a link target is missing. */
    async lstat(file) {
      return fs.lstat(resolve(file));
    },
    /** Inspect an optional entry without following it. */
    async lstatIfExists(file) {
      return fs.lstat(resolve(file)).catch(ignoreMissing);
    },
    /** Include links with missing targets. */
    async isSymlink(file) {
      return (await files.lstatIfExists(file))?.isSymbolicLink() ?? false;
    },
    /** Resolve the path once and transfer ownership of the native handle to the caller. */
    async open(file, flags, mode) {
      const target = resolve(file);
      if (!io.openNative) {
        throw Object.assign(new Error('Native file handles are unavailable on this filesystem'), {
          code: 'ENOTSUP', path: target
        });
      }
      return io.openNative(target, flags, mode);
    },
    read,
    /** Let the iterator open and close the file as the caller consumes lines. */
    readLines: (file, options) => readLines(io, resolve(file), options),
    /** Resolve once and follow this name through file replacements. */
    tail: (file, options) => tail(io, resolve(file), options),
    readIfExists,
    /** Force a binary result regardless of text defaults. */
    async readBuffer(file, options) {
      return fs.readFile(resolve(file), bufferOptions(options));
    },
    /** Keep cancellation distinct from a missing file. */
    async readBufferIfExists(file, options) {
      options?.signal?.throwIfAborted();
      return fs.readFile(resolve(file), bufferOptions(options)).catch(ignoreMissing);
    },
    /** Read only the requested bytes. */
    async readRange(file, options) {
      return readRange(io, resolve(file), options);
    },
    /** Return the stream immediately so the caller can attach an error handler. */
    createReadStream: (file, options) => createReadStream(io, resolve(file), options),
    /** Let the native stream own the destination descriptor and handle backpressure. */
    createWriteStream: (file, options) => createWriteStream(io, resolve(file), options),
    /** Bind the Blob to the resolved path without reading the file into memory. */
    async openBlob(file, options) {
      return openBlob(io, resolve(file), options);
    },
    /** Hash the bytes of the resolved file without decoding its contents. */
    async hash(file, options) {
      return hash(io, resolve(file), options);
    },
    /** Resolve both files against this working directory. */
    async equals(left, right, options) {
      return equals(io, resolve(left), resolve(right), options);
    },
    /** Pass the final path to the writer so temporary files share its parent. */
    async write(file, data, options) {
      return withWriteSource(data, options?.signal, () => write(io, resolve(file), data, options));
    },
    /** Reuse the writer with the append flag fixed. */
    async append(file, data, options) {
      return withWriteSource(data, options?.signal, () => write(io, resolve(file), data, appendOptions(options)));
    },
    /** Update timestamps without truncating the file. */
    async touch(file, options) {
      await touch(io, resolve(file), options);
    },
    /** Coordinate callers using the same resolved name even across process boundaries. */
    async withLock<T>(file: string, action: () => T, options?: LockOptions): Promise<Awaited<T>> {
      return withLock(io, resolve(file), action, options);
    },
    /** Resolve before queuing so relative and absolute spellings share a turn. */
    async update(file, transform, options) {
      return update(io, resolve(file), transform, options);
    },
    readJson: jsonReader(read),
    readJsonIfExists: jsonReader(readIfExists),
    /** Serialize before the writer can create parents or replace an existing file. */
    async writeJson(file, value, options = {}) {
      const settings = jsonWriteOptions(options);
      return write(io, resolve(file), serialize(value, options.spaces), settings);
    },
    /** Share the text update queue for the entire JSON transformation. */
    async updateJson(file, decode, transform, options) {
      return updateJson(io, resolve(file), decode, transform, options);
    },
    readJsonLines: jsonLinesReader(io, resolve),
    tailJsonLines: jsonTailReader(io, resolve),
    /** Stream compact JSON records through the file writer. */
    async writeJsonLines(file, records, options) {
      return withWriteSource(records, options?.signal, () => writeJsonLines(io, resolve(file), records, options));
    },
    /** Insert a missing separator before the first new record. */
    async appendJsonLines(file, records, options) {
      return withWriteSource(records, options?.signal, () => writeJsonLines(io, resolve(file), records, options, true));
    },
    /** Leave directory handle lifetime to the caller. */
    async opendir(dir = '.', options) {
      return fs.opendir(resolve(dir), options);
    },
    readdir,
    /** Keep the iteration root separate from the base for returned paths. */
    async *walk(dir = '.', options) {
      yield* walk(io, pwd, resolve(dir), options);
    },
    /** Keep patterns relative to pwd so wildcards reach the native glob engine unchanged. */
    glob: (pattern, options) => glob(io, pwd, pattern, options),
    /** Create the context directory itself when no subpath is provided. */
    async mkdir(dir = '.', options) {
      await mkdir(io, resolve(dir), options);
    },
    /** Require an existing directory and keep the source basename in the destination context. */
    async copyInto(source, directory, options) {
      const src = resolve(source);

      await copy(io, pwd, src, targetIn(io, src, directory, resolve), options);
    },
    /** Treat the second path as the exact destination of the copied entry. */
    async copyTo(source, destination, options) {
      await copy(io, pwd, resolve(source), resolve(destination), options, options?.parents);
    },
    /** Preserve the source until a cross-device copy has been published. */
    async move(source, dest, options) {
      await move(io, pwd, resolve(source), resolve(dest), options);
    },
    /** Resolve both endpoints against the same directory and retain native rename semantics. */
    async rename(source, destination) {
      await fs.rename(resolve(source), resolve(destination));
    },
    /** Supply the working directory separately so removal can protect it and its ancestors. */
    async remove(file, options) {
      await remove(io, pwd, resolve(file), options);
    },
    /** Request recursive removal of the contents while retaining the named directory. */
    async emptyDir(dir, options) {
      await remove(io, pwd, resolve(dir), options, true);
    },
    /** Apply permissions to a single resolved path unless recursion is requested. */
    async chmod(file, mode, options) {
      await chmod(io, resolve(file), mode, options);
    },
    /** Keep omitted user and group IDs available for per-entry resolution. */
    async chown(file, options) {
      await chown(io, resolve(file), options);
    },
    /** Preserve unspecified IDs on the named entry. */
    async lchown(file, options) {
      await lchown(io, resolve(file), options);
    },
    /** Resolve the target from pwd even when the link lives in a subdirectory. */
    async symlink(target, link) {
      await symlink(io, resolve(target), resolve(link));
    },
    /** Return the stored link text even if it is relative or dangling. */
    async readlink(link, { encoding } = {}) {
      return fs.readlink(resolve(link), { encoding });
    },
    /** Resolve existing filesystem aliases after applying the lexical base path. */
    async realpath(file, { encoding } = {}) {
      return fs.realpath(resolve(file), { encoding });
    }
  });
  return files;
}
