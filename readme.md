# Powered File System

[![npm version](https://img.shields.io/npm/v/pwd-fs.svg?logo=npm&logoColor=white&color=CB3837)](https://www.npmjs.com/package/pwd-fs)
[![Node.js version](https://img.shields.io/node/v/pwd-fs.svg?logo=nodedotjs&logoColor=white&color=339933)](https://www.npmjs.com/package/pwd-fs)
[![TypeScript types](https://img.shields.io/npm/types/pwd-fs.svg?logo=typescript&logoColor=white&color=3178C6)](https://www.npmjs.com/package/pwd-fs)

`pwd-fs` gives each part of a Node.js application its own working directory.
Pass a directory to a function, derive a child directory, and work with
relative paths without changing the working directory of the process.

## Getting Started

Requires Node.js 20 or later.

```bash
npm install pwd-fs
```

```ts
import { createFs } from 'pwd-fs';

const project = createFs('./project');
const src = project.at('src');
const dist = project.at('dist');

async function build() {
  await src.mkdir();
  await dist.mkdir();
  await src.write('hello.txt', 'Hello world');
  await src.copyInto('hello.txt', dist, { overwrite: true });

  console.log(await dist.read('hello.txt'));
}

build().catch(console.error);
```

See the [examples](https://github.com/Woodger-Inc/pwd-fs/blob/main/docs/examples/index.md)
for complete workflows and [Migrating from 3.x](#migrating-from-3x) for API changes.

## Directory Contexts

`createFs(path?)` returns a frozen `FileSystem`. With no argument, it captures
`process.cwd()` at the time of the call. Neither `createFs` nor `at` reads or
creates directories.

- `fs.pwd` is the absolute base directory.
- `fs.at(path)` returns a new context relative to that base.
- `fs.resolve(path)` returns an absolute path without following links.
- `fs.sync` is the matching `FileSystemSync`. Its `at` method also returns a
  synchronous context.

Absolute paths keep their meaning. Relative paths can go above `pwd` through
`..`. A context does not restrict access to a subtree.

```ts
import { createFs } from 'pwd-fs';

const fs = createFs();
const output = fs.sync.at('dist');

output.mkdir();
output.write('message.txt', 'Ready');
console.log(output.read('message.txt'));
```

## API Reference

The two interfaces use the same method names. Asynchronous I/O returns
promises and rejects on failure. Synchronous I/O returns values directly and
throws on failure. `walk` returns an iterator in each interface.

### Files

| Method | Result after awaiting or calling synchronously |
| --- | --- |
| `read(path, options?)` | Text, UTF-8 by default. Accepts an encoding or `{ encoding, flag, signal }`. |
| `readBuffer(path, options?)` | A `Buffer`. Options are `flag` and `signal`. |
| `write(path, data, options?)` | Writes a string, `Buffer` or `Uint8Array`. |
| `readJson(path)` | Parses UTF-8 JSON. The TypeScript result is `unknown` until validated. |
| `writeJson(path, value, options?)` | Serializes before writing UTF-8. Accepts `spaces` (0–10), `mode`, `atomic` and `signal`. |

`write` replaces the contents by default. Use `{ flag: 'a' }` to append or
`{ flag: 'wx' }` to create exclusively. The optional `mode` only affects a new
file and is subject to the process umask. Ordinary writes keep the permissions
of an existing file. Other options are `encoding`, `signal` and `atomic`.

With `{ atomic: true }`, the library writes a temporary file in the same
directory, closes it, and renames it over the destination. This requires
directory write access and supports only the default `'w'` flag. A target
must be missing or a regular file. Symbolic links and other file types raise
`ERR_FS_ATOMIC_TARGET`. Replacement preserves existing rwx bits on POSIX
but creates a new file identity. Other hard links still refer to the old
file. Ownership and extended metadata can change. Durability after power
loss is outside this operation's guarantees.

### Directories and Copies

| Method | Behavior |
| --- | --- |
| `mkdir(path?, options?)` | Creates missing parents. Defaults to the context directory. Existing directories keep their permissions. |
| `readdir(path?, options?)` | Lists names in the directory, defaulting to `pwd`. `{ encoding: null }` returns `Buffer[]`. |
| `copyInto(source, directory, options?)` | Appends the source name to an existing directory path or context. |
| `copyTo(source, destination, options?)` | Uses the exact path supplied. The parent directory must exist. |
| `rename(source, destination)` | Renames or moves an entry to the exact destination. |
| `remove(path, options?)` | Recursively removes the entry. A missing entry raises `ENOENT`. |
| `emptyDir(path, options?)` | Removes the children of a directory and keeps the directory itself. |

Both copy methods copy directories recursively. For example, given a
directory `dist` and a file `src/main.ts`, these calls produce different paths.

```ts
import { createFs } from 'pwd-fs';

async function copySources() {
  const fs = createFs();
  await fs.mkdir('dist');
  await fs.copyInto('src/main.ts', 'dist');    // dist/main.ts
  await fs.copyTo('src/main.ts', 'dist/app.ts');
}
```

Copying to an existing entry fails unless `overwrite: true` is set. Overwrite
removes the target entry before copying, including when it is a link. It does
not merge directories. Overlapping paths raise `ERR_FS_PATH_OVERLAP`.
`filter(source, destination)` receives absolute paths. Returning `false` skips
the entry and its descendants. A filter must return a boolean synchronously.

For `mkdir` and copy, `umask` defaults to `0o000`. On POSIX, the resulting
permissions are `0o777 & ~umask` for created directories and `0o666 & ~umask`
for copied files. Use `{ umask: 0o077 }` for private files and directories.

### Metadata and Links

| Method | Behavior |
| --- | --- |
| `exists(path)` | Returns `false` only for `ENOENT`, including a dangling link. Other failures propagate. |
| `access(path, mode?)` | Succeeds with no return value or raises an error. Modes are `'e'` (default), `'r'`, `'w'` and `'x'`. |
| `stat(path)` | Returns Node.js `Stats` for the target, following links. |
| `lstat(path)` | Returns `Stats` for the entry itself. |
| `symlink(target, path)` | Resolves both paths against the context and creates a link. |
| `readlink(path, options?)` | Reads the stored link target as text. |
| `realpath(path, options?)` | Returns the canonical path as text. |
| `chmod(path, mode, options?)` | Changes permissions on the named entry. |
| `chown(path, options?)` | Sets `uid` or `gid`. Omitted fields retain each entry's own values. |

`readlink` and `realpath` accept `{ encoding }`. Import `bitmask` from
`pwd-fs` to extract the nine permission bits from `stats.mode`.
On Windows, `chown` only checks that the entry exists.

### Traversal

`walk(path?, options?)` yields descendants in depth-first order. It reads
one directory listing at a time as iteration advances. The default start
is `pwd`. Entries have an absolute `path`, a `name`, a `depth`, and the methods
`isFile()`, `isDirectory()` and `isSymbolicLink()`. The first level has depth
1. Set `maxDepth` to 0 to yield nothing or omit it for unlimited depth.

```ts
import { createFs } from 'pwd-fs';

async function listFiles() {
  const fs = createFs();
  for await (const entry of fs.walk('src', { maxDepth: 3 })) {
    if (entry.isFile()) console.log(entry.path);
  }
}
```

- Copy and walk default to `symlinks: 'preserve'`. Copy keeps the stored
  link text. Walk reports the link itself. Use `'skip'` to omit links or
  `'follow'` to visit their targets. Cycles raise `ELOOP`.
- `chmod` and `chown` follow a named link by default. With
  `{ recursive: true }` they visit children before parents and skip links.
  Set `symlinks: 'follow'` to follow links explicitly.
- `remove` and `emptyDir` never descend into a symbolic link encountered
  during traversal. `emptyDir` requires a directory at the starting path.
- Copy, removal and permission changes accept `concurrency` (default 8)
  for asynchronous traversal. After a failure, new branches stop and
  in-flight branches finish before rejection.
- Pass an `AbortSignal` as `signal` to cancel a traversal. Cancellation
  and errors can leave partial results. Neither rolls back finished work.

## Migrating from 3.x

| 3.x | 4.x |
| --- | --- |
| `new PoweredFileSystem(path)` or the default class export | `createFs(path)` |
| Imported `pfs` singleton | Create a context with `createFs()` |
| `pfs.read(path, { sync: true })` | `fs.sync.read(path)` |
| `pfs.read(path, { encoding: null })` | `fs.readBuffer(path)` |
| `pfs.test(path)` | `fs.exists(path)`, with errors other than `ENOENT` preserved |
| `pfs.test(path, { flag: 'r' })` | `fs.access(path, 'r')`, which rejects on failure |
| `pfs.stat(path)` | `fs.lstat(path)` for the original link behavior |
| `pfs.copy(src, dir)` | `fs.copyInto(src, dir, { symlinks: 'follow' })` for the original link behavior |
| `pfs.append(path, data)` | `fs.write(path, data, { flag: 'a' })` |
| `write` with `umask` | Use `mode` on creation or `chmod` to explicitly change permissions |
| Recursive `chmod` or `chown` | Set `recursive: true` and choose the link policy explicitly |
| `PoweredFileSystem.bitmask(mode)` | Named export `bitmask(mode)` |

## License

Licensed under the [MIT License](LICENSE).
