import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSync } from './file-system-sync';
import { targetIn } from './internal/copy-paths';
import { ignoreMissing, isMissing, temporaryPrefix } from './internal/paths';
import { accessMode } from './operations/access';
import { copy } from './operations/copy';
import { glob } from './operations/glob';
import { jsonReader, serialize } from './operations/json';
import { mkdir } from './operations/mkdir';
import { chmod, chown } from './operations/permissions';
import { textOptions } from './operations/read';
import { remove } from './operations/remove';
import { symlink } from './operations/symlink';
import { walk } from './operations/walk';
import { write } from './operations/write';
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
 * @returns A context with promise-based I/O and a matching `sync` interface.
 * @example
 * const project = createFs('./project');
 * const output = project.at('dist');
 * output.sync.mkdir();
 */
export function createFs(directory: string | URL = process.cwd()): FileSystem {
  const pwd = path.resolve(typeof directory === 'string' ? directory : fileURLToPath(directory));
  const resolve = (file: string) => path.resolve(pwd, file);

  async function statIfExists(file: string) {
    return fs.stat(resolve(file)).catch(ignoreMissing);
  }

  async function read(file: string, options?: BufferEncoding | ReadOptions) {
    return fs.readFile(resolve(file), textOptions(options));
  }

  async function readIfExists(file: string, options?: BufferEncoding | ReadOptions) {
    return fs.readFile(resolve(file), textOptions(options)).catch(ignoreMissing);
  }

  function readdir(dir?: string, options?: { encoding?: BufferEncoding }): Promise<string[]>;
  function readdir(dir: string, options: { encoding: null }): Promise<Buffer[]>;
  async function readdir(dir = '.', { encoding = 'utf8' }: { encoding?: BufferEncoding | null } = {}): Promise<string[] | Buffer[]> {
    return encoding === null ? fs.readdir(resolve(dir), { encoding: 'buffer' }) : fs.readdir(resolve(dir), { encoding });
  }

  return Object.freeze<FileSystem>({
    pwd,
    resolve,
    sync: createSync(pwd),
    at: dir => createFs(resolve(dir)),
    async tempDir(prefix) {
      const dir = await fs.mkdtempDisposable(temporaryPrefix(pwd, prefix));
      return Object.freeze<TemporaryFileSystem>({
        ...createFs(dir.path),
        [Symbol.asyncDispose]: () => dir.remove()
      });
    },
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
    async access(file, mode) {
      await fs.access(resolve(file), accessMode(mode));
    },
    async stat(file) {
      return fs.stat(resolve(file));
    },
    statIfExists,
    async isFile(file) {
      return (await statIfExists(file))?.isFile() ?? false;
    },
    async isDirectory(file) {
      return (await statIfExists(file))?.isDirectory() ?? false;
    },
    async lstat(file) {
      return fs.lstat(resolve(file));
    },
    read,
    readIfExists,
    async readBuffer(file, options) {
      return fs.readFile(resolve(file), { ...options, encoding: null });
    },
    async write(file, data, options) {
      return write(resolve(file), data, options);
    },
    readJson: jsonReader(read),
    readJsonIfExists: jsonReader(readIfExists),
    async writeJson(file, value, { spaces, ...options } = {}) {
      return write(resolve(file), serialize(value, spaces), options);
    },
    readdir,
    async *walk(dir = '.', options) {
      yield* walk(pwd, resolve(dir), options);
    },
    glob: (pattern, options) => glob(pwd, pattern, options),
    async mkdir(dir = '.', options) {
      await mkdir(resolve(dir), options);
    },
    async copyInto(source, directory, options) {
      const src = resolve(source);
      await copy(pwd, src, targetIn(src, directory, resolve), { ...options, parents: false });
    },
    async copyTo(source, destination, options) {
      await copy(pwd, resolve(source), resolve(destination), options);
    },
    async rename(source, destination) {
      await fs.rename(resolve(source), resolve(destination));
    },
    async remove(file, options) {
      await remove(pwd, resolve(file), options);
    },
    async emptyDir(dir, options) {
      await remove(pwd, resolve(dir), options, true);
    },
    async chmod(file, mode, options) {
      await chmod(resolve(file), mode, options);
    },
    async chown(file, options) {
      await chown(resolve(file), options);
    },
    async symlink(target, link) {
      await symlink(resolve(target), resolve(link));
    },
    async readlink(link, options) {
      return fs.readlink(resolve(link), options);
    },
    async realpath(file, options) {
      return fs.realpath(resolve(file), options);
    }
  });
}
