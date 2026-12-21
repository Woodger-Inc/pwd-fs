/**
 * Binds the asynchronous API and its sync companion to a fixed working directory.
 * The context resolves user paths and owns temporary directories. Operation modules
 * handle traversal, replacement and other filesystem effects.
 */

import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSync } from './file-system-sync';
import { targetIn } from './internal/copy-paths';
import { ignoreMissing, isMissing, temporaryPrefix } from './internal/paths';
import { jsonWriteOptions } from './internal/write-options';
import { accessMode } from './operations/access';
import { equals, hash } from './operations/content';
import { copy } from './operations/copy';
import { findUp } from './operations/find-up';
import { glob } from './operations/glob';
import { jsonReader, serialize } from './operations/json';
import { mkdir } from './operations/mkdir';
import { move } from './operations/move';
import { chmod, chown } from './operations/permissions';
import { bufferOptions, openBlob, readLines, textOptions } from './operations/read';
import { remove } from './operations/remove';
import { createReadStream, createWriteStream } from './operations/streams';
import { symlink } from './operations/symlink';
import { tempFile } from './operations/temp-file';
import { update, updateJson } from './operations/update';
import { walk } from './operations/walk';
import { write } from './operations/write';
import { manifest, verify } from './operations/manifest';
import { diff, snapshot } from './operations/snapshot';
import { planChanges, syncTo } from './operations/sync';
import { watch } from './operations/watch';
import { checkPortability } from './operations/portability';
import type { FileSystem, ReadOptions, TemporaryFileSystem } from './types';

/**
 * Create a unique directory in the system temporary directory.
 * @param prefix A single name fragment. Defaults to `'pwd-fs-'`.
 * @example
 * await using files = await createTempFs();
 * await files.write('data.txt', 'temporary');
 */
export async function createTempFs(prefix?: string): Promise<TemporaryFileSystem> {
  return createFs(tmpdir()).tempDir(prefix);
}

/**
 * Create an immutable working directory context without reading or creating the directory.
 * Relative paths resolve against the captured base. Absolute paths and `..` can leave it.
 *
 * @param directory A path string or a file: URL for the working directory.
 * Defaults to `process.cwd()` when called.
 * @returns A context with asynchronous I/O and a `sync` view for blocking operations.
 * @example
 * const project = createFs('./project');
 * const output = project.at('dist');
 * output.sync.mkdir();
 */
export function createFs(directory: string | URL = process.cwd()): FileSystem {
  const pwd = path.resolve(typeof directory === 'string' ? directory : fileURLToPath(directory));

  /** Resolve against the captured directory, even if the process changes its working directory. */
  const resolve = (file: string) => path.resolve(pwd, file);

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

  return Object.freeze<FileSystem>({
    pwd,
    resolve,
    sync: createSync(pwd),
    /** Derive an independent context without creating its directory. */
    at: dir => createFs(resolve(dir)),
    /** Expose cleanup only on the newly allocated directory context. */
    async tempDir(prefix) {
      const dir = await fs.mkdtempDisposable(temporaryPrefix(pwd, prefix));

      return Object.freeze<TemporaryFileSystem>({
        ...createFs(dir.path),
        /** Await recursive cleanup of this temporary directory at scope exit. */
        [Symbol.asyncDispose]: () => dir.remove()
      });
    },
    /** Allocate a disposable file directly in the working directory. */
    async tempFile(prefix) {
      return tempFile(temporaryPrefix(pwd, prefix, 'file'));
    },
    /** Resolve the starting directory while keeping listing paths relative to it. */
    async snapshot(dir = '.', options) {
      return snapshot(resolve(dir), options);
    },
    diff,
    /** Produce a content listing without timestamps or root path. */
    async manifest(dir = '.', options) {
      return manifest(resolve(dir), options);
    },
    /** Scan a caller-selected directory independently of the input manifest. */
    async verify(expected, dir = '.', options) {
      return verify(expected, resolve(dir), options);
    },
    /** Bind both endpoints and capture a one-use preview. */
    planChanges: (dest, options) => planChanges(pwd, dest, options),
    /** Apply changes immediately without retaining a deferred preview. */
    syncTo: (dest, options) => syncTo(pwd, dest, options),
    /** Register the watcher on first iteration and report paths relative to pwd. */
    watch: (dir = '.', options) => watch(pwd, resolve(dir), options),
    /** Scan names using the selected directory as the base for issue paths. */
    async checkPortability(dir = '.', options) {
      return checkPortability(resolve(dir), options);
    },
    /** Search the context and its ancestors for a project marker. */
    findUp: (name, options) => findUp(pwd, name, options),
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
    /** Resolve the path once and transfer ownership of the native handle to the caller. */
    async open(file, flags, mode) {
      return fs.open(resolve(file), flags, mode);
    },
    read,
    /** Let the iterator open and close the file as the caller consumes lines. */
    readLines: (file, options) => readLines(resolve(file), options),
    readIfExists,
    /** Force a binary result regardless of text defaults. */
    async readBuffer(file, options) {
      return fs.readFile(resolve(file), bufferOptions(options));
    },
    /** Return the stream immediately so the caller can attach an error handler. */
    createReadStream: (file, options) => createReadStream(resolve(file), options),
    /** Let the native stream own the destination descriptor and handle backpressure. */
    createWriteStream: (file, options) => createWriteStream(resolve(file), options),
    /** Bind the Blob to the resolved path without reading the file into memory. */
    async openBlob(file, options) {
      return openBlob(resolve(file), options);
    },
    /** Hash the bytes of the resolved file without decoding its contents. */
    async hash(file, options) {
      return hash(resolve(file), options);
    },
    /** Resolve both files against this working directory. */
    async equals(left, right, options) {
      return equals(resolve(left), resolve(right), options);
    },
    /** Pass the final path to the writer so temporary files share its parent. */
    async write(file, data, options) {
      return write(resolve(file), data, options);
    },
    /** Resolve before queuing so relative and absolute spellings share a turn. */
    async update(file, transform, options) {
      return update(resolve(file), transform, options);
    },
    readJson: jsonReader(read),
    readJsonIfExists: jsonReader(readIfExists),
    /** Serialize before the writer can create parents or replace an existing file. */
    async writeJson(file, value, options = {}) {
      const settings = jsonWriteOptions(options);
      return write(resolve(file), serialize(value, options.spaces), settings);
    },
    /** Share the text update queue for the entire JSON transformation. */
    async updateJson(file, decode, transform, options) {
      return updateJson(resolve(file), decode, transform, options);
    },
    readdir,
    /** Keep the iteration root separate from the base for returned paths. */
    async *walk(dir = '.', options) {
      yield* walk(pwd, resolve(dir), options);
    },
    /** Keep patterns relative to pwd so wildcards reach the native glob engine unchanged. */
    glob: (pattern, options) => glob(pwd, pattern, options),
    /** Create the context directory itself when no subpath is provided. */
    async mkdir(dir = '.', options) {
      await mkdir(resolve(dir), options);
    },
    /** Require an existing directory and keep the source basename in the destination context. */
    async copyInto(source, directory, options) {
      const src = resolve(source);

      await copy(pwd, src, targetIn(src, directory, resolve), options);
    },
    /** Treat the second path as the exact destination of the copied entry. */
    async copyTo(source, destination, options) {
      await copy(pwd, resolve(source), resolve(destination), options, options?.parents);
    },
    /** Preserve the source until a cross-device copy has been published. */
    async move(source, dest, options) {
      await move(pwd, resolve(source), resolve(dest), options);
    },
    /** Resolve both endpoints against the same directory and retain native rename semantics. */
    async rename(source, destination) {
      await fs.rename(resolve(source), resolve(destination));
    },
    /** Supply the working directory separately so removal can protect it and its ancestors. */
    async remove(file, options) {
      await remove(pwd, resolve(file), options);
    },
    /** Request recursive removal of the contents while retaining the named directory. */
    async emptyDir(dir, options) {
      await remove(pwd, resolve(dir), options, true);
    },
    /** Apply permissions to a single resolved path unless recursion is requested. */
    async chmod(file, mode, options) {
      await chmod(resolve(file), mode, options);
    },
    /** Keep omitted user and group IDs available for per-entry resolution. */
    async chown(file, options) {
      await chown(resolve(file), options);
    },
    /** Resolve the target from pwd even when the link lives in a subdirectory. */
    async symlink(target, link) {
      await symlink(resolve(target), resolve(link));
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
}
