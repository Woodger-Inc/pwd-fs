import fs from 'node:fs';
import path from 'node:path';
import { targetIn } from './internal/copy-paths';
import { ifPresentSync, isMissing, temporaryPrefix } from './internal/paths';
import { accessMode } from './operations/access';
import { copySync } from './operations/copy';
import { globSync } from './operations/glob';
import { jsonReaderSync, serialize } from './operations/json';
import { mkdirSync } from './operations/mkdir';
import { chmodSync, chownSync } from './operations/permissions';
import { textOptions } from './operations/read';
import { removeSync } from './operations/remove';
import { symlinkSync } from './operations/symlink';
import { walkSync } from './operations/walk';
import { writeSync } from './operations/write';
import type { FileSystemSync, ReadOptions, TemporaryFileSystemSync } from './types';

export function createSync(pwd: string): FileSystemSync {
  const resolve = (file: string) => path.resolve(pwd, file);

  function statIfExists(file: string) {
    const resolved = resolve(file);
    return ifPresentSync(() => fs.statSync(resolved));
  }

  function read(file: string, options?: BufferEncoding | ReadOptions) {
    const settings = textOptions(options);
    settings.signal?.throwIfAborted();
    return fs.readFileSync(resolve(file), settings);
  }

  function readIfExists(file: string, options?: BufferEncoding | ReadOptions) {
    const settings = textOptions(options);
    settings.signal?.throwIfAborted();
    const resolved = resolve(file);
    return ifPresentSync(() => fs.readFileSync(resolved, settings));
  }

  function readdir(dir?: string, options?: { encoding?: BufferEncoding }): string[];
  function readdir(dir: string, options: { encoding: null }): Buffer[];
  function readdir(dir = '.', { encoding = 'utf8' }: { encoding?: BufferEncoding | null } = {}): string[] | Buffer[] {
    return encoding === null ? fs.readdirSync(resolve(dir), { encoding: 'buffer' }) : fs.readdirSync(resolve(dir), { encoding });
  }

  return Object.freeze<FileSystemSync>({
    pwd,
    resolve,
    at: dir => createSync(resolve(dir)),
    tempDir(prefix) {
      const dir = fs.mkdtempDisposableSync(temporaryPrefix(pwd, prefix));
      return Object.freeze<TemporaryFileSystemSync>({
        ...createSync(dir.path),
        [Symbol.dispose]: () => dir.remove()
      });
    },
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
    access: (file, mode) => fs.accessSync(resolve(file), accessMode(mode)),
    stat: file => fs.statSync(resolve(file)),
    statIfExists,
    isFile: file => statIfExists(file)?.isFile() ?? false,
    isDirectory: file => statIfExists(file)?.isDirectory() ?? false,
    lstat: file => fs.lstatSync(resolve(file)),
    read,
    readIfExists,
    readBuffer(file, options) {
      options?.signal?.throwIfAborted();
      return fs.readFileSync(resolve(file), { ...options, encoding: null });
    },
    write: (file, data, options) => writeSync(resolve(file), data, options),
    readJson: jsonReaderSync(read),
    readJsonIfExists: jsonReaderSync(readIfExists),
    writeJson(file, value, { spaces, ...options } = {}) {
      return writeSync(resolve(file), serialize(value, spaces), options);
    },
    readdir,
    walk: (dir = '.', options) => walkSync(pwd, resolve(dir), options),
    glob: (pattern, options) => globSync(pwd, pattern, options),
    mkdir: (dir = '.', options) => mkdirSync(resolve(dir), options),
    copyInto(source, directory, options) {
      const src = resolve(source);
      copySync(pwd, src, targetIn(src, directory, resolve), { ...options, parents: false });
    },
    copyTo: (source, dest, options) => copySync(pwd, resolve(source), resolve(dest), options),
    rename: (source, dest) => fs.renameSync(resolve(source), resolve(dest)),
    remove: (file, options) => removeSync(pwd, resolve(file), options),
    emptyDir: (dir, options) => removeSync(pwd, resolve(dir), options, true),
    chmod: (file, mode, options) => chmodSync(resolve(file), mode, options),
    chown: (file, options) => chownSync(resolve(file), options),
    symlink: (target, link) => symlinkSync(resolve(target), resolve(link)),
    readlink: (link, options) => fs.readlinkSync(resolve(link), options),
    realpath: (file, options) => fs.realpathSync(resolve(file), options)
  });
}
