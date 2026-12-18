/**
 * Module asynchronous recursive filesystem algorithms.
 *
 * Allowed here:
 * - traversing filesystem trees with callback-based Node APIs;
 * - preserving recursive chmod, chown, copy, remove, empty, and mkdir semantics;
 * - normalizing callback completion for concurrent recursive branches.
 *
 * This file must not contain public path-aware wrapper overloads or synchronous variants.
 */

import fs, { NoParamCallback } from 'node:fs';
import path from 'node:path';
import { checkCopyPaths } from './copy-paths';
import { normalizeError } from './powered-file-system/normalize-error';

export interface ICopyOptions {
  umask: number;
  overwrite: boolean;
  filter?: (src: string, dest: string) => boolean;
}

function once(callback: NoParamCallback): NoParamCallback {
  let called = false;

  return (err) => {
    // Recursive branches can fail concurrently; report only the first terminal result.
    if (called) {
      return;
    }

    called = true;
    callback(err);
  };
}

/**
 * Applies chmod depth-first so directories are updated after their contents.
 */
export function chmod(src: string, mode: number, callback: NoParamCallback) {
  callback = once(callback);
  let reduce = 0;

  const applyMode = () => {
    try {
      fs.chmod(src, mode, callback);
    }
    catch (reason) {
      callback(normalizeError(reason));
    }
  };

  fs.stat(src, (err, stats) => {
    if (err) return callback(err);

    if (stats.isDirectory()) {
      fs.readdir(src, (err, list) => {
        if (err) {
          return callback(err);
        }

        if (list.length === 0) {
          return applyMode();
        }

        reduce = list.length;

        for (const loc of list) {
          chmod(path.join(src, loc), mode, (err) => {
            if (err) {
              return callback(err);
            }

            if (--reduce === 0) {
              applyMode();
            }
          });
        }
      });
    }
    else {
      applyMode();
    }
  });
}

/**
 * Applies ownership recursively while preserving current values when uid/gid are omitted.
 */
export function chown(src: string, uid: number | undefined, gid: number | undefined, callback: NoParamCallback) {
  callback = once(callback);
  let reduce = 0;

  fs.stat(src, (err, stats) => {
    if (err) {
      return callback(err);
    }

    // `0` is a valid uid/gid, so only nullish values mean "preserve current owner".
    const nextUid = uid ?? stats.uid;
    const nextGid = gid ?? stats.gid;
    const applyOwnership = () => {
      try {
        fs.chown(src, nextUid, nextGid, callback);
      }
      catch (reason) {
        callback(normalizeError(reason));
      }
    };

    if (stats.isDirectory()) {
      fs.readdir(src, (err, list) => {
        if (err) {
          return callback(err);
        }
        
        if (list.length === 0) {
          return applyOwnership();
        }

        reduce = list.length;

        for (const loc of list) {
          chown(path.join(src, loc), uid, gid, (err) => {
            if (err) {
              return callback(err);
            }

            if (--reduce === 0) {
              applyOwnership();
            }
          });
        }
      });
    }
    else {
      applyOwnership();
    }
  });
}

/**
 * Copies a file system node into the target directory, creating directories as needed.
 */
export function copy(src: string, dir: string, options: ICopyOptions, callback: NoParamCallback) {
  callback = once(callback);

  fs.stat(src, (err, stat) => {
    if (err) {
      return callback(err);
    }

    const loc = path.basename(src);
    const dest = path.join(dir, loc);

    if (dest === src) {
      return callback(new Error(`Source and destination are identical: ${src}`));
    }

    try {
      if (options.filter && options.filter(src, dest) === false) {
        return callback(null);
      }
    }
    catch (reason) {
      return callback(normalizeError(reason));
    }

    const prepareTarget = (create: () => void) => {
      const replace: NoParamCallback = (err) => {
        if (err) return callback(err);
        if (!options.overwrite) return create();

        fs.rm(dest, { recursive: true, force: true }, (err) => {
          if (err) return callback(err);

          create();
        });
      };

      try {
        if (!stat.isDirectory() && !options.overwrite) {
          return create();
        }

        checkCopyPaths(src, dir, replace);
      }
      catch (reason) {
        callback(normalizeError(reason));
      }
    };

    if (stat.isDirectory()) {
      fs.readdir(src, (err, list) => {
        if (err) {
          return callback(err);
        }

        const mode = 0o777 & ~options.umask;
        const finish = () => {
          if (process.platform === 'win32') {
            return callback(null);
          }

          fs.chmod(dest, mode, callback);
        };

        prepareTarget(() => {
          // Keep the directory writable until all children have been copied.
          fs.mkdir(dest, { mode: process.platform === 'win32' ? mode : 0o700 }, (err) => {
            if (err) {
              if (err.code === 'EEXIST') {
                err = new Error(`Target already exists: ${dest}`);
              }

              return callback(err);
            }

            if (list.length === 0) {
              return finish();
            }

            let reduce = list.length;

            for (const item of list) {
              copy(path.join(src, item), dest, options, (err) => {
                if (err) {
                  return callback(err);
                }

                if (--reduce === 0) {
                  finish();
                }
              });
            }
          });
        });
      });
    }
    else {
      const mode = 0o666 & ~options.umask;

      prepareTarget(() => {
        fs.copyFile(src, dest, fs.constants.COPYFILE_EXCL, (err) => {
          if (err) {
            return callback(err);
          }

          fs.chmod(dest, mode, callback);
        });
      });
    }
  });
}

/**
 * Removes files, directories, and symlinks without following symbolic links.
 */
export function remove(src: string, callback: NoParamCallback) {
  fs.rm(src, { recursive: true, force: false }, once(callback));
}

/**
 * Removes all entries inside a directory while preserving the directory itself.
 */
export function emptyDir(src: string, callback: NoParamCallback) {
  callback = once(callback);

  fs.readdir(src, (err, list) => {
    if (err) {
      return callback(err);
    }

    if (list.length === 0) {
      return callback(null);
    }

    let reduce = list.length;

    for (const loc of list) {
      fs.rm(path.join(src, loc), { recursive: true, force: false }, (err) => {
        if (err) {
          return callback(err);
        }

        if (--reduce === 0) {
          callback(null);
        }
      });
    }
  });
}

/**
 * Creates a directory tree with the permissions derived from the provided umask.
 */
export function mkdir(dir: string, umask: number, callback: NoParamCallback) {
  const mode = 0o777 & ~umask;

  const createMode = process.platform === 'win32' ? mode : 0o700;
  fs.mkdir(dir, { recursive: true, mode: createMode }, (err, firstCreated) => {
    if (err || !firstCreated || process.platform === 'win32') {
      return callback(err);
    }

    // Work from the leaf up and never cross the first newly created directory.
    const applyMode = (current: string) => {
      if (!current.startsWith(firstCreated + path.sep)) {
        return fs.chmod(firstCreated, mode, callback);
      }

      fs.chmod(current, mode, (err) => {
        if (err) {
          return callback(err);
        }

        applyMode(path.dirname(current));
      });
    };

    // Match the UTF-8 path returned by mkdir even for unpaired surrogates.
    applyMode(Buffer.from(dir).toString());
  });
}
