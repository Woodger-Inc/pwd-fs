# Powered File System

[![npm version](https://img.shields.io/npm/v/pwd-fs.svg?logo=npm&logoColor=white&color=CB3837)](https://www.npmjs.com/package/pwd-fs)
[![Node.js version](https://img.shields.io/node/v/pwd-fs.svg?logo=nodedotjs&logoColor=white&color=339933)](https://www.npmjs.com/package/pwd-fs)
[![TypeScript types](https://img.shields.io/npm/types/pwd-fs.svg?logo=typescript&logoColor=white&color=3178C6)](https://www.npmjs.com/package/pwd-fs)
[![CI on develop](https://img.shields.io/github/actions/workflow/status/Woodger-Inc/pwd-fs/ci.yml.svg?branch=develop&label=CI&logo=githubactions&logoColor=white)](https://github.com/Woodger-Inc/pwd-fs/actions/workflows/ci.yml?query=branch%3Adevelop)

[`pwd-fs`](https://woodger.org/pwd-fs) is a cross-platform filesystem library
for Node.js. Each part of your application can use its own working directory
without calling `process.chdir()`. Use relative paths to find files, copy
directory trees and manage permissions.

The [platform guarantees](https://github.com/Woodger-Inc/pwd-fs/blob/main/docs/standards.md)
explain which behaviors are portable and where native filesystem rules apply.
For example, you can use `fs.glob('src/**/*.ts')` on Linux, macOS and Windows.
The returned paths use each system's native separators.
The [CI workflow](https://github.com/Woodger-Inc/pwd-fs/blob/main/.github/workflows/ci.yml)
runs the test suite on all three platforms.

## Installation

`pwd-fs` requires Node.js 24.8.0 or later. For upgrades, see the
[3.x to 4.0 migration guide](https://github.com/Woodger-Inc/pwd-fs/blob/main/docs/migration-3-to-4.md).

```bash
npm install pwd-fs
```

## Quick Start

Save this example as `src/main.ts` in a TypeScript project that compiles to `dist/`.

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

Build the project and run the example from the project root.

```console
$ node dist/main.js
Hello world
```

## Architecture

Each directory context resolves relative paths against its own `pwd`.
In the [Quick Start](#quick-start), `copyInto` reads `hello.txt` from
`src.pwd` and writes a copy with the same name in `dist.pwd`.

```text
                 +-------------------------------+
                 | FileSystem and FileSystemSync |
                 +---------------+---------------+
                                 v
                    Path resolution and checks
                                 |
         +-----------------------+-----------------------+
         v                       v                       v
Reading and writing    Traversal and search     Copying and removal
         |                       |                       |
         +-----------------------+-----------------------+
                                 v
                       Filesystem adapter
                                 |
                 +---------------+---------------+
                 v                               v
           Node.js adapter                Memory adapter
       node:fs + node:fs/promises         Private memfs volume
       createFs(), createTempFs()         createMemoryFs()
```

The factory selects the storage. Both interfaces share the same path
checks, traversal, atomic replacement and synchronization code.
Use [`createMemoryFs()`](#creatememoryfs) to run application code against
an isolated set of files in a test.

## Documentation

- Browse the [examples](https://github.com/Woodger-Inc/pwd-fs/blob/main/docs/examples/index.md)
  for complete workflows or look up individual methods in the [API reference](#api-reference).
  Run the examples in an empty working directory as they create and replace files.
- Read [standards and platform guarantees](https://github.com/Woodger-Inc/pwd-fs/blob/main/docs/standards.md)
  to learn how paths, permissions, atomic writes and symbolic links behave across platforms.
- See the [changelog](CHANGELOG.md) for release history, the
  [roadmap](https://github.com/Woodger-Inc/pwd-fs/blob/main/docs/roadmap.md) for upcoming work
  and the [development policies](https://woodger.org/development) for contributor guidelines.

## API Reference

The package exports [`createFs`](#createfs), [`createMemoryFs`](#creatememoryfs),
[`createTempFs`](#createtempfs), [`bitmask`](#bitmask) and
[`WriteFinalizationError`](#writefinalizationerror) at runtime.
Import interfaces and option types with `import type`.

| Task | API |
| --- | --- |
| Set the working directory | [`createFs`](#createfs), [`pwd`](#pwd), [`at`](#at), [`resolve`](#resolve), [`sync`](#sync) |
| Keep operations inside a project | [Restricted contexts](#restricted-contexts) |
| Create an isolated filesystem in memory | [`createMemoryFs`](#creatememoryfs) |
| Create temporary directories and files | [`createTempFs`](#createtempfs), [`tempDir`](#tempdir), [`tempFile`](#tempfile) |
| Work with a native file handle | [`open`](#open) |
| Read and write files | [`read`](#read), [`readLines`](#readlines), [`readIfExists`](#readifexists), [`readBuffer`](#readbuffer), [`readBufferIfExists`](#readbufferifexists), [`readRange`](#readrange), [`openBlob`](#openblob), [`write`](#write), [`append`](#append), [`touch`](#touch), [`update`](#update) |
| Coordinate writers across processes | [`withLock`](#withlock), [update ordering](#update-ordering) |
| Stream files | [`createReadStream`](#createreadstream), [`createWriteStream`](#createwritestream), [streaming writes](#streaming-writes), [stream pipelines](#stream-pipelines) |
| Hash and compare files | [`hash`](#hash), [`equals`](#equals), [`sameFile`](#samefile) |
| Measure a directory and manage duplicate files | [`directorySize`](#directorysize), [`findDuplicates`](#findduplicates), [`planDeduplication`](#plandeduplication) |
| Parse and serialize JSON | [`readJson`](#readjson), [`readJsonIfExists`](#readjsonifexists), [`writeJson`](#writejson), [`updateJson`](#updatejson) |
| Process JSON Lines | [`readJsonLines`](#readjsonlines), [`writeJsonLines`](#writejsonlines), [`appendJsonLines`](#appendjsonlines) |
| Read recent lines and follow growing files | [`tail`](#tail), [`tailJsonLines`](#tailjsonlines) |
| Work with directories | [`findUp`](#findup), [`mkdir`](#mkdir), [`readdir`](#readdir), [`opendir`](#opendir), [`walk`](#walk), [`glob`](#glob) |
| Copy or move entries | [`copyInto`](#copyinto), [`copyTo`](#copyto), [`rename`](#rename), [`move`](#move) |
| Compare or verify trees | [`snapshot`](#snapshot), [`diff`](#diff), [`manifest`](#manifest), [`verify`](#verify) |
| Synchronize directories | [`planChanges`](#planchanges), [`syncTo`](#syncto) |
| Preview and apply related operations | [`batch`](#batch) |
| Monitor changes and check filenames | [`watch`](#watch), [`watchChanges`](#watchchanges), [`checkPortability`](#checkportability) |
| Manage file length, timestamps, hard links and capacity | [`truncate`](#truncate), [`utimes`](#utimes), [`lutimes`](#lutimes), [`link`](#link), [`statfs`](#statfs) |
| Delete entries | [`remove`](#remove), [`emptyDir`](#emptydir) |
| Check access and metadata | [`exists`](#exists), [`access`](#access), [`stat`](#stat), [`statIfExists`](#statifexists), [`size`](#size), [`lstat`](#lstat), [`lstatIfExists`](#lstatifexists) |
| Identify a file or directory | [`isFile`](#isfile), [`isDirectory`](#isdirectory), [`isSymlink`](#issymlink) |
| Work with symbolic links | [`symlink`](#symlink), [`readlink`](#readlink), [`realpath`](#realpath) |
| Manage permissions | [`chmod`](#chmod), [`chown`](#chown), [`lchown`](#lchown), [`bitmask`](#bitmask) |

See also [copy options](#copy-options), [link policies](#symbolic-link-policies),
[concurrency and cancellation](#concurrency-and-cancellation) and
[error handling](#error-handling).

### Calling Conventions

- `fs` denotes a `FileSystem` returned by a factory. Use `await` for a
  promise and `for await...of` for an async iterator. [`createReadStream`](#createreadstream)
  and [`createWriteStream`](#createwritestream) return Node.js streams immediately.
- `fs.sync` is a `FileSystemSync`. It returns values directly and throws
  on failure. Synchronous I/O blocks the event loop. Only the async
  interface supports [`open`](#open), `createReadStream`, `createWriteStream`,
  [`watch`](#watch), [`watchChanges`](#watchchanges), [`tail`](#tail), [`tailJsonLines`](#tailjsonlines),
  [`openBlob`](#openblob) and [streaming writes](#streaming-writes).
- `at`, `resolve` and `diff` return immediately on either interface. `readLines`,
  `readJsonLines`, `tail`, `tailJsonLines`, `walk`, `watch`, `watchChanges` and asynchronous
  `glob` return lazy iterators. I/O errors surface as you consume them.
  `sync.glob` returns an array.
- Context methods take string paths. Each relative path, including both arguments of
  a two-path operation, resolves against the calling context's `pwd`.
  `copyInto`, `planChanges` and `syncTo` also accept a destination context
  on the same storage. Passing a context from a different memory volume
  or mixing a disk context with a memory context raises `EXDEV`.
- A successful `void` operation returns `undefined`. A successful
  `Promise<void>` resolves to `undefined`.

### Directory Contexts

#### `createFs`

`createFs(directory?: string | URL, options?: FileSystemOptions)` → `FileSystem`

Captures an absolute working directory and returns a frozen context.
Omitting `directory` captures `process.cwd()` at the time of the call.
A later `process.chdir()` leaves existing contexts unchanged. You can
create a context before its directory exists. A `URL` must use the `file:`
scheme. In an ES module, `createFs(new URL('./assets/', import.meta.url))`
selects a directory next to the module. A string is always a filesystem path.

```ts
import { createFs, type FileSystem, type FileSystemSync } from 'pwd-fs';

const project: FileSystem = createFs('./project');
const src = project.at('src');
const output: FileSystemSync = project.sync.at('dist');

console.log(src.pwd === project.resolve('src'));       // true
console.log(output.pwd === project.at('dist').pwd);   // true
```

#### Restricted Contexts

Set `restricted: true` to catch accidental access outside a project.
The initial directory becomes the fixed `root`. Each call to `at()` changes
the working directory of the new context while keeping that same boundary.
`sync` and `tempDir()` inherit it too.

```text
  workspace/
  +-- secrets.json             outside root
  +-- project/                 root = project.pwd
      +-- package.json         src.read('../package.json')
      +-- src/                 src.pwd
      |   +-- index.js ----+
      +-- dist/            |   dist.pwd
          +-- index.js <---+   src.copyInto('index.js', dist)
```

```ts
import { createFs } from 'pwd-fs';

const project = createFs('./workspace/project', { restricted: true });
const src = project.at('src');
const dist = project.at('dist');

async function build() {
  console.log(src.root === dist.root); // true
  await src.read('../package.json');
  await dist.mkdir();
  await src.copyInto('index.js', dist, { overwrite: true });
  await src.read('../../secrets.json'); // rejects with ERR_FS_OUTSIDE_ROOT
}

build().catch(console.error);
```

- `FileSystemOptions.restricted` defaults to `false`. Unrestricted contexts
  have no `root` property. Both modes allow absolute paths and `..`.
  A restricted context checks the normalized result against `root`, including
  both endpoints of a transfer and paths in [batches](#batch) and [sync plans](#planchanges).
- `resolve()` and `at()` check paths immediately without touching storage.
  I/O checks links as it follows them. You can inspect a link with `lstat()`
  or `readlink()` and remove it even when reading its target would fail.
  Stream factories check the path before returning a stream.
- [`findUp()`](#findup) stops at `root`. [`glob()`](#glob) checks the starting
  directory of each pattern and skips directory links during wildcard traversal.
- The parent of a missing root must already exist. Use `await project.mkdir()`
  before [durable writes](#durable-writes) on POSIX so the write can finish
  without opening a directory above `root`.

**Use trusted directories.** A restricted context cannot isolate untrusted
code. A path can change between a check and the operation. Hard-linked
files may also have names outside the project. See the
[path guarantees](https://github.com/Woodger-Inc/pwd-fs/blob/main/docs/standards.md#directory-contexts-and-paths).

#### `createMemoryFs`

`createMemoryFs(initial?: MemoryFiles, options?: MemoryFileSystemOptions)` → `FileSystem`

Creates a private filesystem backed by [memfs](https://github.com/streamich/memfs).
The package installs `memfs` as a dependency and loads it on the first
call to `createMemoryFs()`.
Each call starts with an empty volume. Use the same application function
with a disk context in production and a memory context in tests.

```ts
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createMemoryFs, type FileSystem } from 'pwd-fs';

async function build(project: FileSystem) {
  await project.mkdir('dist');
  await project.copyTo('src/index.ts', 'dist/index.ts');
}

test('copies the entry point', async () => {
  const project = createMemoryFs({
    'package.json': '{"name":"example"}',
    'src/index.ts': 'export const value = 42;'
  });

  await build(project);
  assert.strictEqual(project.sync.read('dist/index.ts'), 'export const value = 42;');
});
```

`MemoryFiles` is a `Readonly<Record<string, string | Uint8Array | null>>`.
Keys are paths. Strings supply UTF-8 text, byte arrays supply binary data
and `null` creates a directory. Initialization creates missing parents.
Two files resolving to the same path raise `EEXIST`. Later writes use the
usual [`parents` option](#write).

- By default, `pwd` starts at the platform root, such as `/` or `C:\`. The volume root is
  protected from removal and emptying. Use `project.at('work')` for a
  directory you can empty.
- `createMemoryFs({ 'src/main.ts': '' }, { root: 'project', restricted: true })`
  creates `project` on the private volume and resolves initial paths from
  there. The same [boundary](#restricted-contexts) applies during initialization.
- `at()`, `sync`, `tempDir()` and `tempFile()` use the same volume.
  Absolute paths and symbolic links also resolve inside that volume.
  A path string by itself carries no storage information.
- [`open()`](#open) requires an OS file handle and raises `ENOTSUP` in
  memory. Streams work on either storage. [`openBlob()`](#openblob)
  captures a snapshot of the bytes in memory.
- [Durable writes](#durable-writes) require persistent storage. Setting
  `durable: true` raises `ENOTSUP` before changing the volume.
- Use [`createTempFs()`](#createtempfs) to test host permissions, available
  disk space, native glob behavior or operating system notifications.
  See the [storage guarantees](https://github.com/Woodger-Inc/pwd-fs/blob/main/docs/standards.md#storage-adapters).

#### `createTempFs`

`createTempFs(prefix?: string, options?: FileSystemOptions)` → `Promise<TemporaryFileSystem>`

Creates a unique working directory inside the system temporary directory
returned by `os.tmpdir()`. Use `await using` to delete it and its contents
automatically when the block exits, including when an error is thrown.
With `restricted: true` the new directory becomes the [root](#restricted-contexts).

```ts
import { createTempFs } from 'pwd-fs';

async function render() {
  await using files = await createTempFs('preview-');
  await files.write('index.html', '<h1>Preview</h1>');
  return await files.read('index.html');
}

render().then(console.log).catch(console.error);
```

#### `tempDir`

`tempDir(prefix?: string)` → `Promise<TemporaryFileSystem>`
or `TemporaryFileSystemSync` with `sync`

Creates a unique child of the context's existing `pwd`. A missing parent
raises `ENOENT`. Both `tempDir` and `createTempFs` default to the prefix
`'pwd-fs-'`. Pass a non-empty name fragment such as `'build-'`. Path
components, `'.'` and `'..'` raise `TypeError`.

```ts
import { createFs } from 'pwd-fs';

const project = createFs();
{
  using scratch = project.sync.tempDir('build-');
  scratch.write('output.txt', 'Ready');
  console.log(scratch.read('output.txt')); // Ready
}
// The build directory and output.txt have been removed.
```

`TemporaryFileSystem` extends `FileSystem` and `AsyncDisposable`.
`TemporaryFileSystemSync` extends `FileSystemSync` and `Disposable`.
Use `await using` and `using` respectively. A plain `const` binding requires
explicit disposal through `[Symbol.asyncDispose]()` or `[Symbol.dispose]()`.
Cleanup errors propagate. Keep the original directory at its path until
disposal. The usual [`remove('.')` protection](#remove) still applies.

#### `tempFile`

`tempFile(prefix?: string)` → `Promise<TemporaryFile>` or `TemporaryFileSync` with `sync`

Creates an empty file exclusively in the existing `pwd` and returns its
absolute `path` and a `write` method. The prefix defaults to `'pwd-fs-'`.
The same rules as [`tempDir`](#tempdir) apply, and a file prefix cannot
contain a colon. On POSIX, the creation mode is `0o600` before the umask.

```ts
import { createTempFs } from 'pwd-fs';

async function preview() {
  await using files = await createTempFs();
  let path: string;
  {
    await using file = await files.tempFile('export-');
    path = file.path;
    await file.write('id,name\n');
    await file.write(['1,Ada\n', '2,Lin\n']);
    console.log(await files.read(path));
  }
  console.log(await files.exists(path)); // false
}

preview().catch(console.error);
```

`TemporaryFile.write(data: WriteData)` returns `Promise<void>` and accepts
[streaming sources](#streaming-writes). Await each write before starting
the next one. With `using file = fs.sync.tempFile()`, pass a string or
`Uint8Array` to `file.write(data)`. Both forms continue at the current
file position and encode strings as UTF-8.

On block exit, including on errors, disposal closes the file and removes
its original path if it still refers to that file. The identity check and
removal are separate operations. Avoid concurrent changes to that path.
With a plain `const`, call `await file[Symbol.asyncDispose]()` or
`file[Symbol.dispose]()` explicitly. Later writes fail with `EBADF`.

#### `pwd`

`readonly pwd: string`

The absolute base directory of the context. Both interfaces implement
`FileSystemPaths`, which exposes `pwd`, `resolve` and the optional
[`readonly root?: string`](#restricted-contexts). Reading `pwd` does
not check whether the directory still exists.

#### `at`

`at(path: string)` → `FileSystem` or `FileSystemSync` on the sync interface

Creates a new context with `resolve(path)` as its base. The original stays
unchanged. `fs.at('src').at('lib')` and `fs.at('src/lib')` use the same base.
Call [`mkdir()`](#mkdir) on a new context to create its directory.

#### `resolve`

`resolve(path: string)` → `string` on both interfaces

Resolves and normalizes a path without accessing the filesystem.
`resolve('.')` returns `pwd`. Absolute inputs and `..` can reach locations
outside `pwd`. Validate untrusted paths separately. To follow symbolic
links and check that a target exists, use [`realpath`](#realpath).

#### `sync`

`readonly sync: FileSystemSync` on `FileSystem`

The synchronous context uses the same `pwd`. Its `at` method also returns
a synchronous context. You only need to select `sync` once.

```ts
import { createFs } from 'pwd-fs';

const output = createFs('./project').sync.at('dist');
output.mkdir();
output.write('message.txt', 'Ready');
console.log(output.read('message.txt')); // Ready
```

### Files

#### `open`

`open(path: string, flags?: string | number, mode?: number)` → `Promise<FileHandle>`

On disk, opens a file relative to `pwd` and returns a native
[Node.js FileHandle](https://nodejs.org/docs/latest-v24.x/api/fs.html#class-filehandle).
Memory contexts reject this call with `ENOTSUP`.
Use it for positional I/O, truncation or synchronization. The default flag
is `'r'` for reading. Use `'r+'` to update an existing file or `'wx+'` to
create one exclusively for reading and writing. Numeric flags also work.
The creation mode defaults to `0o666` before the process umask. The parent
must exist. Errors such as `ENOENT` and `EEXIST` retain their native codes.

```ts
import { createTempFs } from 'pwd-fs';

async function edit() {
  await using files = await createTempFs();
  await using file = await files.open('data.bin', 'wx+', 0o600);
  await file.write('abcdef');
  await file.truncate(4);
  await file.sync();
}

edit().catch(console.error);
```

The caller owns the handle. `await using` closes it when the block exits.
Otherwise call `await file.close()` in a `finally` block. Closing a handle
leaves the file on disk. Writes through the handle take effect directly.

#### `read`

`read(path: string, options?: BufferEncoding | ReadOptions)`
→ `Promise<string>` or `string` with `sync`

Reads the entire file as text. Pass an encoding directly or supply
`ReadOptions`. For example, `read('logo.png', 'base64')` returns a string
containing the Base64 representation of the file.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `encoding` | `BufferEncoding` | `'utf8'` | How to turn the bytes into a string. See [Node.js encodings](https://nodejs.org/api/buffer.html#buffers-and-character-encodings). |
| `flag` | `string` | `'r'` | How to open the file. See [Node.js file flags](https://nodejs.org/docs/latest-v24.x/api/fs.html#file-system-flags). |
| `signal` | `AbortSignal` | Omitted | Requests cancellation of the read. |

#### `readLines`

`readLines(path: string, options?: BufferEncoding | ReadOptions)`
→ `AsyncIterableIterator<string>` or `IterableIterator<string>` with `sync`

Reads text in blocks using the same options as [`read`](#read). UTF-8 is
the default. Each iteration yields one line without its LF or CRLF ending.
Blank lines yield `''`. A lone CR stays in the text. An empty file yields
no lines, and a final newline adds no extra line.

The iterator opens the file on the first `next()` and buffers up to one
unfinished line between reads. It checks `signal` before opening, between
reads and between lines. Finishing the loop, leaving it early or encountering
an error closes the file. If you call `next()` manually and stop early,
use `await iterator.return?.()` or `iterator.return?.()` with `sync`.

```ts
import { createTempFs } from 'pwd-fs';

async function scanLog() {
  await using files = await createTempFs();
  await files.write('app.log', 'Ready\r\nERROR timeout\nDone');

  for await (const line of files.readLines('app.log')) {
    if (!line.startsWith('ERROR')) continue;
    console.log(line); // ERROR timeout
    break;
  }
}

scanLog().catch(console.error);
```

For synchronous iteration, use `for (const line of files.sync.readLines('app.log'))`.

#### `tail`

`tail(path: string, options?: TailOptions)` → `AsyncIterableIterator<string>`

Reads the last 10 UTF-8 lines of a regular file in their original order.
The first iteration locates the requested suffix by scanning backwards in
64 KiB blocks. The reader then moves forwards, keeping one unfinished line
between reads. It strips LF and CRLF and preserves blank lines.

```ts
import { createTempFs } from 'pwd-fs';

async function followLog() {
  await using files = await createTempFs();
  await files.write('app.log', 'started\nready\n');
  const recent = await Array.fromAsync(files.tail('app.log', { lines: 1 }));
  console.log(recent); // ['ready']

  const options = { lines: 1, follow: true, signal: AbortSignal.timeout(5000) };
  for await (const line of files.tail('app.log', options)) {
    console.log(line); // ready, then done
    if (line === 'done') break;
    await files.append('app.log', 'done\n');
  }
}

followLog().catch(console.error);
```

Both `tail` and [`tailJsonLines`](#tailjsonlines) accept `TailOptions` on
disk and memory volumes. Both are async-only.

| Option | Default | Behavior |
| --- | --- | --- |
| `lines?: number` | `10` | Non-negative safe integer. Select the last N lines on the initial open. Zero skips completed history. |
| `follow?: boolean` | `false` | Keep reading the same path across appends, truncation and rotation. |
| `pollInterval?: number` | `1000` | Recheck the path after this many milliseconds without a notification. Accepts integers from 1 through 2147483647. |
| `maxLineBytes?: number` | Unlimited | Positive safe integer. Limit each selected line in bytes, excluding LF or CRLF. A longer line raises `RangeError` with `path` and `lineNumber`. |
| `signal?: AbortSignal` | Omitted | Stop reading and reject a pending read with the cancellation reason. |

With `follow: false`, the last line counts even without a newline. A missing
file raises `ENOENT`. With `follow: true`, the reader counts only completed
lines and waits for LF before yielding a partial line. This includes a
fragment already present when starting with `lines: 0`. If the path is
missing, the reader waits for creation and starts at byte zero.

```text
        Find the last N lines
                  |
                  v
       Read complete lines <---------------------+
                  |                              |
                  v                              |
     Directory event or poll timer               |
                  |                              |
                  v                              |
         Check path and size                     |
                  |                              |
      +-----------+-----------+                  |
      |           |           |                  |
    Append     Truncate    Replace               |
      |           |           |                  |
    Resume      Reset       Reopen               |
      |           |           |                  |
      +-----------+-----------+------------------+
```

The reader watches the parent directory and rechecks the path periodically,
even if native notifications fail. On replacement it drains complete lines
visible on the old handle, discards any unfinished fragment and starts the
new file from the beginning. Detected truncation also resets the reader.
Updates can be missed if several files rotate between checks or a rewrite
recreates the sampled bytes. See the [platform guarantees](https://github.com/Woodger-Inc/pwd-fs/blob/main/docs/standards.md#following-files).

Breaking out of the loop closes the handle and subscription. When using
`next()` manually, call `await iterator.return?.()` to stop, including
while a read is waiting for a change.

#### `readIfExists`

`readIfExists(path: string, options?: BufferEncoding | ReadOptions)`
→ `Promise<string | undefined>` or `string | undefined` with `sync`

Accepts the same options as [`read`](#read). A missing file or link target
(`ENOENT`) returns `undefined`. An empty file returns `''`. Other errors
propagate. For a default value, use `(await fs.readIfExists('.env')) ?? ''`.

#### `readBuffer`

`readBuffer(path: string, options?: Omit<ReadOptions, 'encoding'>)`
→ `Promise<Buffer>` or `Buffer` with `sync`

Reads raw bytes. Accepts the same `flag` and `signal` as `read`. Both
methods raise `ENOENT` for a missing file with the default read flag.

```ts
import { createFs } from 'pwd-fs';

async function readSample() {
  const fs = createFs();
  await fs.write('sample.bin', new Uint8Array([0, 255, 16]));

  const bytes = await fs.readBuffer('sample.bin');
  const hex = fs.sync.read('sample.bin', { encoding: 'hex' });
  console.log(bytes.length, hex); // 3 00ff10
}

readSample().catch(console.error);
```

#### `readBufferIfExists`

`readBufferIfExists(path: string, options?: Omit<ReadOptions, 'encoding'>)`
→ `Promise<Buffer | undefined>` or `Buffer | undefined` with `sync`

Accepts the same options as [`readBuffer`](#readbuffer). An empty file
returns a zero-length buffer. Only `ENOENT` returns `undefined`.

#### `readRange`

`readRange(path: string, options: ReadRangeOptions)`
→ `Promise<Buffer>` or `Buffer` with `sync`

Reads up to `length` bytes starting at `offset` (default `0`). Both values
must be non-negative safe integers, as must their sum. Pass `signal` to
request cancellation. The result ends at EOF and can be empty. The method
opens the file even for a zero-length request.

```ts
const header = await fs.readRange('image.png', { length: 8 });
const chunk = await fs.readRange('image.png', { offset: 8, length: 4 });
```

#### `createReadStream`

`createReadStream(path: string, options?: BufferEncoding | ReadStreamOptions)`
→ `ReadStream`

Returns a native [Node.js file stream](https://nodejs.org/docs/latest-v24.x/api/fs.html#fscreatereadstreampath-options)
for the path resolved against `pwd`. Pass it directly to [`write()`](#streaming-writes)
or [`pipeline()`](#stream-pipelines), or read chunks with `for await...of`.
The stream yields `Buffer` chunks by default. Pass `'utf8'` or
`{ encoding: 'utf8' }` for strings.

| `ReadStreamOptions` | Default | Meaning |
| --- | --- | --- |
| `start?: number` | `0` | First byte to read, counting from zero. |
| `end?: number` | End of file | Last byte to read, inclusive. |
| `encoding?: BufferEncoding` | Omitted | Decode bytes into strings across chunk boundaries. |
| `highWaterMark?: number` | `65536` | Buffer threshold in bytes. Must be a positive safe integer. |
| `signal?: AbortSignal` | Omitted | Destroy the stream with an `AbortError` on cancellation. |

For a file containing `ABCDEFGH`, the range `{ start: 2, end: 5 }` reads
four bytes. Offsets refer to bytes even when decoding text, so a range
can split a multibyte character.

```text
                    start        end
                      |           |
                      v           v
Byte offset   0   1   2   3   4   5   6   7
File          A   B   C   D   E   F   G   H
                      +-----------+
                            |
                            v
                          CDEF
```

An invalid range or buffer threshold throws immediately. Opening the file
happens asynchronously. Start consuming the stream right away or attach an
`error` listener to handle failures such as `ENOENT`. The stream closes its
file on completion or error. Call `stream.destroy()` if you abandon it.

#### `createWriteStream`

`createWriteStream(path: string, options?: BufferEncoding | WriteStreamOptions)`
→ `WriteStream`

Returns a native [Node.js write stream](https://nodejs.org/docs/latest-v24.x/api/fs.html#fscreatewritestreampath-options)
for direct output under the usual context path rules. The parent must
exist. Pass the stream to `pipeline()` or call `end()` and await
`finished()` from `node:stream/promises`. The stream owns its descriptor
and closes it on completion or error. Call `destroy()` if you abandon it.

| `WriteStreamOptions` | Default | Meaning |
| --- | --- | --- |
| `flag?: string` | `'w'` | Truncate on open. Use `'a'` to append, `'wx'` for exclusive creation or `'r+'` to update an existing file. |
| `mode?: number` | `0o666` | Permissions requested for a new file before the process umask. |
| `start?: number` | Omitted | Byte offset for positional writes. Use with `'r+'` to preserve surrounding bytes. |
| `encoding?: BufferEncoding` | `'utf8'` | Encode string chunks. A string option is shorthand for this field. |
| `highWaterMark?: number` | Node.js default | Positive safe integer controlling the buffer threshold in bytes. |
| `signal?: AbortSignal` | Omitted | Reject an already cancelled request synchronously. Later cancellation destroys the stream. |

```ts
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { createTempFs } from 'pwd-fs';

async function compress() {
  await using files = await createTempFs();
  await files.write('app.log', 'started\nfinished\n');
  await pipeline(
    files.createReadStream('app.log'),
    createGzip(),
    files.createWriteStream('app.log.gz', { flag: 'wx' })
  );
}

compress().catch(console.error);
```

An invalid offset or buffer threshold throws immediately. Opening errors
such as `ENOENT` and `EEXIST` arrive through the stream. A direct write
can leave a partial file on failure. For parent creation, atomic replacement
or conditional output, pass the last stage to [`write()`](#stream-pipelines).

#### `openBlob`

`openBlob(path: string, options?: OpenBlobOptions)` → `Promise<Blob>`

On disk, opens a file as a [file-backed Blob](https://nodejs.org/docs/latest-v24.x/api/fs.html#fsopenasblobpath-options)
without loading its contents into memory. Pass the result to `FormData`
or use `blob.stream()` to read it in chunks. The method follows symbolic
links. A missing file raises `ENOENT` and a directory raises `EISDIR`.

| `OpenBlobOptions` | Default | Meaning |
| --- | --- | --- |
| `type?: string` | `''` | MIME type for the Blob. The filename does not determine the type. |
| `signal?: AbortSignal` | Omitted | Request cancellation while opening the file. Later reads use the Blob's own API. |

In memory, the Blob retains the bytes it contained when opened.
On disk, keep the file available and unchanged until all reads or uploads finish.
Changing it can cause a later read to fail with a `DOMException`. When
using a temporary context, finish consuming the Blob before the context
goes out of scope.

```ts
import { createTempFs } from 'pwd-fs';

async function prepareReport() {
  await using files = await createTempFs();
  await files.write('report.txt', 'Ready');
  const report = await files.openBlob('report.txt', { type: 'text/plain' });

  const form = new FormData();
  form.append('document', report, 'report.txt');
  const part = form.get('document');
  if (part instanceof File) {
    console.log(part.name, part.type, await part.text()); // report.txt text/plain Ready
  }
}

prepareReport().catch(console.error);
```

#### `hash`

`hash(path: string, options?: string | HashOptions)`
→ `Promise<string>` or `string` with `sync`

Computes a digest of the raw file bytes. By default, `hash('archive.zip')`
returns a lowercase SHA-256 hex string. Pass an algorithm name directly,
as in `hash('archive.zip', 'sha512')`, or supply `HashOptions`.

| Option | Default | Meaning |
| --- | --- | --- |
| `algorithm?: string` | `'sha256'` | An algorithm accepted by `createHash` in the running Node.js build. Unsupported names raise an error. |
| `encoding?: 'hex' \| 'base64' \| 'base64url'` | `'hex'` | How to encode the digest. The input bytes are never decoded as text. |
| `signal?: AbortSignal` | Omitted | Request cancellation before opening the file or between reads. |

#### `equals`

`equals(left: string, right: string, options?: EqualsOptions)`
→ `Promise<boolean>` or `boolean` with `sync`

Resolves both paths against `pwd` and compares the file contents byte for
byte. For regular files, different sizes immediately give `false`. Otherwise
the comparison stops at the first differing block or when both files end.
`EqualsOptions` accepts `signal` for cancellation.

Both methods follow symbolic links and read in blocks of 64 KiB per file.
A missing file raises `ENOENT`, even when both paths are the same. Neither
method takes a snapshot, so concurrent writes can affect the result.

```ts
import { createTempFs } from 'pwd-fs';

async function checkCopy() {
  await using files = await createTempFs();
  await files.write('original.bin', Uint8Array.of(0, 255, 16));
  await files.copyTo('original.bin', 'copy.bin');

  const checksum = await files.hash('original.bin', 'sha256');
  console.log(checksum.length); // 64
  console.log(await files.equals('original.bin', 'copy.bin')); // true

  files.sync.write('copy.bin', Uint8Array.of(0, 255, 17));
  console.log(files.sync.equals('original.bin', 'copy.bin')); // false
}

checkCopy().catch(console.error);
```

#### `write`

`write(path: string, data: WriteData, options?: WriteOptions)`
→ `Promise<WriteResult>`

`sync.write(path: string, data: WriteChunk, options?: WriteOptions)`
→ `WriteResult`

Creates a file or replaces its contents. The parent directory must exist
unless `parents` is enabled. An ordinary write through a
symbolic link addresses the link's target.

`WriteChunk` is `string | Uint8Array`, including Node.js `Buffer` values.
`WriteData` accepts a single chunk, an `Iterable<WriteChunk>` or an
`AsyncIterable<WriteChunk>`. See [streaming writes](#streaming-writes).

| `WriteOptions` | Type | Default | Meaning |
| --- | --- | --- | --- |
| `encoding` | `BufferEncoding` | `'utf8'` | Converts string data to bytes. Binary data is written directly. |
| `flag` | `string` | `'w'` | Replace contents with `'w'`, append with `'a'` or create exclusively with `'wx'`. |
| `mode` | `number` | `0o666` | Creation permissions subject to the process umask. Existing rwx permissions are preserved. |
| `parents` | `boolean` | `false` | Create missing parent directories using the process umask. |
| `ifChanged` | `boolean` | `false` | Skip identical bytes. [Streaming inputs](#conditional-streaming-writes) require `atomic: true` for this option. |
| `atomic` | `boolean` | `false` | Publish a completed temporary file by rename or exclusive link. See [atomic writes](#atomic-writes). |
| `durable` | `boolean` | `false` | Request [file and directory synchronization](#durable-writes) where supported. |
| `signal` | `AbortSignal` | Omitted | Request cancellation. An interrupted ordinary write can leave partial data. |

`WriteResult` is `'written' | 'unchanged'`. By default, every successful
write returns `'written'`. With `ifChanged: true`, matching bytes return
`'unchanged'` and preserve the file's identity and modification time, even
with `atomic: true`. Comparison requires read access. For a single chunk,
the writer may read the whole existing file into memory. Streaming writes
compare in blocks. Concurrent writers can still change the destination.
Only `'w'` or an omitted `flag` works with `ifChanged`. Other flags raise `TypeError`.

Use `'wx'` to create a new file and fail with `EEXIST` if it already exists.
This avoids a separate existence check. To change an existing file's
permissions, use [`chmod`](#chmod).

```ts
import { createFs } from 'pwd-fs';

async function logBuild() {
  const fs = createFs('./logs');
  await fs.mkdir('.', { umask: 0o077 });
  await fs.write('build.log', 'started\n', { mode: 0o600 });
  await fs.write('build.log', 'finished\n', { flag: 'a' });
}

logBuild().catch(console.error);
```

#### Streaming Writes

Pass a generator, an array of chunks or a Node.js `Readable` that yields
strings or byte arrays to `write()`. The writer consumes the source once,
in order. It encodes each string separately and writes bytes as supplied.
It adds no separators. For pre-serialized JSON Lines (JSONL), include the
newline in each record. If your source yields JavaScript values, use
[`writeJsonLines`](#writejsonlines) to serialize them and add the separators.

```ts
import { createTempFs } from 'pwd-fs';

async function* events(signal: AbortSignal): AsyncIterable<string> {
  for (const sequence of [1, 2]) {
    signal.throwIfAborted();
    yield JSON.stringify({ sequence }) + '\n';
  }
}

async function record() {
  await using files = await createTempFs();
  const file = 'recordings/events.jsonl';
  const signal = AbortSignal.timeout(30_000);

  await files.write(file, events(signal), { parents: true, signal });
  for await (const line of files.readLines(file)) console.log(line);
}

record().catch(console.error);
```

The writer waits for each chunk to finish writing before asking for the
next one. This provides backpressure without buffering the whole input.
The source can still buffer data internally. An empty source with the
default flag creates or truncates the file.

- By default, a successful streaming write returns `'written'`. To skip
  identical output, enable both `atomic` and `ifChanged`.
- An ordinary write with the default flag truncates the destination before
  reading the source. Use a separate output path when transforming a file.
- An ordinary write makes data visible as it arrives. A source error or
  cancellation can leave a partial file, including an incomplete last record.
  Use [atomic writes](#atomic-writes) to publish only a completed file.
  A continuous stream must finish before atomic replacement can occur.
- `write()`, `append()`, `writeJsonLines()` and `appendJsonLines()` take
  ownership of a Node.js `Readable` as soon as you pass it in. They handle
  stream errors and destroy the source on failure or cancellation, even if
  the destination leaves `root` or the signal was already aborted. For a custom async iterator, a
  pending `next()` can delay cancellation. Pass the same signal to the
  producer and use it to cancel any pending reads.

#### Conditional Streaming Writes

Use `{ atomic: true, ifChanged: true }` with a finite stream. The writer
consumes the source once, closes the temporary file and compares its bytes
with the destination using [`equals()`](#equals). The comparison works
across chunk boundaries and stops at the first difference.

```text
           Iterable / AsyncIterable
                      |
                      v
               Temporary file
                      |
                      v
           Compare with destination
                      |
            +---------+---------+
            |                   |
            v                   v
        Identical      Different or missing
            |                   |
            v                   v
     Remove temporary    Rename temporary
            |                   |
            v                   v
       'unchanged'          'written'
```

```ts
import { createTempFs } from 'pwd-fs';

async function generate() {
  await using files = await createTempFs();
  const options = { parents: true, atomic: true, ifChanged: true };
  const path = 'dist/catalog.txt';

  console.log(await files.write(path, ['one\n', 'two\n'], options)); // written
  console.log(await files.write(path, ['one\ntwo\n'], options));     // unchanged
}

generate().catch(console.error);
```

Even an unchanged write needs disk space for the full output. On a match
the destination keeps its identity and modification time. Cancellation
or failure before replacement triggers cleanup of the temporary file.
Without `atomic: true`, a streaming write with `ifChanged: true` raises
`TypeError` before creating parents, opening the destination or iterating.

#### Stream Pipelines

Use [`pipeline()`](https://nodejs.org/docs/latest-v24.x/api/stream.html#streampipelinesource-transforms-destination-options)
to connect a source, a transform and a destination. The last function
passes the transformed chunks to `write()` and returns its result.

```text
+-------------------------- pipeline() --------------------------+

      pwd-fs                  Node.js                 pwd-fs
+----------------+      +----------------+      +----------------+
|                |      |                |      |                |
|     Source     | ---> |   Transform    | ---> |  Destination   |
|                |      |                |      |                |
+----------------+      +----------------+      +----------------+
createReadStream()      Transform               createWriteStream()
readLines()             AsyncGenerator          write()
openBlob()                                        atomic, ifChanged
  -> blob.stream()                                parents, signal
```

This example compresses a log without loading the entire file into memory.
The same signal cancels the pipeline and the write. The archive appears
at its final path only after gzip finishes and the temporary file closes.

```ts
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { createTempFs } from 'pwd-fs';

async function compress() {
  await using files = await createTempFs();
  await files.write('app.log', 'started\nfinished\n');
  const signal = AbortSignal.timeout(30_000);

  const result = await pipeline(
    files.createReadStream('app.log', { signal }),
    createGzip(),
    source => files.write('backup/app.log.gz', source, {
      atomic: true,
      parents: true,
      signal
    }),
    { signal }
  );

  console.log(result); // written
}

compress().catch(console.error);
```

For line-by-line transforms, [`readLines()`](#readlines) removes line
endings. Yield each output line with its own `\n` to keep records separate.
For a Web stream, call `blob.stream()` on the result of [`openBlob()`](#openblob).

#### Atomic Writes

With `{ atomic: true }`, `write`, `writeJson` and `writeJsonLines` create a
temporary file in the destination directory. By default, they write and close
it, then rename it over the destination. The caller needs permission to create
and rename entries there.

- The target must be missing or a regular file. A directory, symbolic link
  or other file type raises `ERR_FS_ATOMIC_TARGET`.
- `write` and `writeJsonLines` use replacement for `'w'` or an omitted `flag`.
  They also support exclusive creation with `'wx'`. Other flags raise `TypeError`.
- Replacement preserves existing rwx bits on POSIX. The new file has a
  different identity, so other hard links still refer to the old contents.
  Ownership and extended metadata can change.
- A failure before the rename leaves the original entry in place. The
  library attempts to clean up the temporary file. To request storage
  synchronization as well, enable [`durable`](#durable-writes).

Use `'wx'` to publish only if the name is still free when the write finishes.

```ts
await files.write('exports/report.csv', rows, {
  atomic: true, flag: 'wx', parents: true
});
```

```text
   Write and close sibling
             |
             v
    Link to destination
             |
      +------+------+
      |             |
   Name free     Name taken
      |             |
  'written'       EEXIST
      |             |
      +------+------+
             v
   Remove temporary name
```

Any existing entry, including a dangling symlink, causes `EEXIST`. A conflict
detected up front leaves the source unread. The final hard link prevents
overwrites even if another writer creates the destination during streaming.
Filesystems without hard links report their native error. Exclusive creation
cannot be combined with `ifChanged`. If publication succeeds but removing
the temporary name fails, [`WriteFinalizationError`](#writefinalizationerror)
reports `published: true`. Retrying exclusive creation would encounter the
already published file.

#### Durable Writes

Use `atomic: true` to control when readers see the new file. Use
`durable: true` to request a flush to storage before the call succeeds.
Both options default to `false`. You can combine them on `write()`,
`writeJson()`, `writeJsonLines()`, `update()`, `updateJson()` and
[single-file copies](#atomic-and-durable-copies), including their
synchronous versions.

```ts
import { createFs, WriteFinalizationError } from 'pwd-fs';

const files = createFs('./state');

files.writeJson('config.json', { port: 3000 }, {
  parents: true,
  atomic: true,
  durable: true
}).catch((error: unknown) => {
  if (error instanceof WriteFinalizationError && error.published) {
    console.error('Config published, flush failed', error.path, error.cause);
  }
  else console.error(error);
  process.exitCode = 1;
});
```

For an atomic write with `durable: true`, the writer finishes the file
before changing the destination name.

```text
      Write temporary file
      Restore existing mode
               |
               v
       Sync file and close  ---- failure ---> Destination unchanged
               |
               v
     Rename or link into place
               |
               v
      Remove temporary name
       (after linking only)
               |
               v
     Sync directories (POSIX) -- failure ---> File already published
               |
               v
           'written'
```

- Direct writes sync the open destination. Readers can see changes while
  the write is in progress. [`append()`](#append) and
  [`appendJsonLines()`](#appendjsonlines) accept `durable: true` on both
  interfaces. They sync the file once after consuming the whole input.
- Linux and macOS also sync the containing directory. With `parents: true`
  the writer works up through the first pre-existing parent. Windows
  syncs the file only. Memory volumes raise `ENOTSUP`.
- An `'unchanged'` result skips synchronization of the existing file and
  its directory. A conditional stream still syncs its temporary file
  before comparing the bytes.
- A sync request can add latency. Power-loss protection depends on the
  [platform, filesystem and device](https://github.com/Woodger-Inc/pwd-fs/blob/main/docs/standards.md#durable-writes).
  Check [`WriteFinalizationError.published`](#writefinalizationerror)
  before retrying an operation such as an append or a counter update.

#### `append`

`append(path: string, data: WriteData, options?: AppendOptions)`
→ `Promise<WriteResult>`

`sync.append(path: string, data: WriteChunk, options?: AppendOptions)`
→ `WriteResult`

Equivalent to [`write`](#write) with `flag: 'a'`. Accepts `parents`, `mode`,
`encoding`, [`durable`](#durable-writes) and `signal`. Creates a missing
file and returns `'written'` on success. Supply your own separators.
Partial output can remain on failure and concurrent writers can
interleave chunks.

#### `touch`

`touch(path: string, options?: TouchOptions)` → `Promise<void>` or `void` with `sync`

Sets access and modification times to the current time, following symbolic
links. Existing bytes and permissions stay intact. A missing path becomes
an empty file. Set `parents: true` to create missing directories or `mode`
to request creation permissions for the file.

```ts
await fs.touch('logs/build.log', { parents: true, mode: 0o600 });
await fs.append('logs/build.log', 'started\n');
```

#### `update`

`update(path: string, transform: Updater<string>, options?: UpdateOptions)`
→ `Promise<WriteResult>`

`sync.update(path: string, transform: SyncUpdater<string>, options?: UpdateOptions)`
→ `WriteResult`

Reads an existing file as text and passes the entire string to `transform`.
Return the replacement string or, on the async interface, a promise for it.
A missing file raises `ENOENT` without running the callback. If the callback
fails or returns a non-string value, the operation skips the write.

`UpdateOptions` accepts `encoding` for both reading and writing (default
`'utf8'`), `atomic`, `durable`, `ifChanged` and `signal`. The [write options](#write)
and [update ordering](#update-ordering) apply. All three booleans default to `false`.

```ts
import { createTempFs } from 'pwd-fs';

async function migrateLinks() {
  await using files = await createTempFs();
  await files.write('readme.md', 'See /v3/api');
  const migrate = (text: string) => text.replaceAll('/v3/', '/v4/');
  const options = { atomic: true, ifChanged: true };

  console.log(await files.update('readme.md', migrate, options)); // written
  console.log(files.sync.update('readme.md', migrate, options));  // unchanged
}

migrateLinks().catch(console.error);
```

#### `readJson`

`readJson(path: string)` → `Promise<unknown>` or `unknown` with `sync`

`readJson<T>(path: string, decode: Decoder<T>)` → `Promise<Awaited<T>>`

`sync.readJson<T>(path: string, decode: SyncDecoder<T>)` → `T`

Reads UTF-8 text and parses it with `JSON.parse`. Invalid JSON raises
`SyntaxError`. A valid value can be an object, array, primitive or `null`.
Without a decoder, narrow the result before using its properties.

`Decoder<T>` is a function `(value: unknown) => T`. Validate or transform
the parsed value and return it. TypeScript infers the result from the
decoder. The asynchronous reader awaits a returned promise. A `SyncDecoder<T>`
must return a synchronous value. A promise causes a `TypeError`.

#### `readJsonIfExists`

`readJsonIfExists(path: string)` → `Promise<unknown>` or `unknown` with `sync`

`readJsonIfExists<T>(path: string, decode: Decoder<T>)` → `Promise<Awaited<T> | undefined>`

`sync.readJsonIfExists<T>(path: string, decode: SyncDecoder<T>)` → `T | undefined`

For `ENOENT` during the read, the result is `undefined` and the decoder
does not run. A JSON `null` remains `null` before decoding. Parse failures
and decoder errors propagate, even if the decoder throws an error with
code `ENOENT`. Without a decoder the type `unknown` already includes `undefined`.

#### `writeJson`

`writeJson(path: string, value: unknown, options?: JsonWriteOptions)`
→ `Promise<WriteResult>` or `WriteResult` with `sync`

Serializes with `JSON.stringify` before opening the destination and writes
UTF-8 without adding a trailing newline. When you reuse an options object,
`writeJson` ignores `encoding` and `flag` and replaces the contents.
Serialization failures leave an existing file untouched. A circular
reference or a top-level `undefined` raises `TypeError`. The result follows
the [`write`](#write) rules.

| `JsonWriteOptions` | Default | Meaning |
| --- | --- | --- |
| `spaces?: number` | `0` | Indentation per level. An integer from 0 to 10 is required. Other values raise `RangeError`. |
| `mode?: number` | `0o666` | Creation permissions, subject to the process umask. |
| `parents?: boolean` | `false` | Create missing parents after successful serialization. |
| `ifChanged?: boolean` | `false` | Compare serialized UTF-8 bytes including indentation. |
| `atomic?: boolean` | `false` | Use the same [replacement rules](#atomic-writes) as `write`. |
| `durable?: boolean` | `false` | Request the same [storage synchronization](#durable-writes) as `write`. |
| `signal?: AbortSignal` | Omitted | Request cancellation of the write. |

```ts
import { createFs } from 'pwd-fs';

function decodeConfig(value: unknown) {
  if (value && typeof value === 'object' && 'port' in value && typeof value.port === 'number') {
    return { port: value.port };
  }
  throw new TypeError('Expected a numeric port');
}

async function loadConfig() {
  const fs = createFs();
  const file = 'config/app.json';
  await fs.writeJson(file, { port: 3000 }, { parents: true, spaces: 2, atomic: true });
  const config = await fs.readJson(file, decodeConfig);
  console.log(config.port); // 3000
  const local = fs.sync.readJsonIfExists('config/local.json', decodeConfig);
  console.log(local?.port ?? config.port);
}

loadConfig().catch(console.error);
```

#### `updateJson`

`updateJson<T>(path: string, decode: Decoder<T>, transform: Updater<Awaited<T>>, options?: JsonUpdateOptions)`
→ `Promise<WriteResult>`

`sync.updateJson<T>(path: string, decode: SyncDecoder<T>, transform: SyncUpdater<T>, options?: JsonUpdateOptions)`
→ `WriteResult`

Reads existing UTF-8 JSON and passes the parsed value to the required
[decoder](#readjson). The decoder determines the type that `transform`
receives and returns. The async interface awaits both callbacks. The sync
interface rejects a promise from either callback with `TypeError`.

`JsonUpdateOptions` accepts `spaces`, `atomic`, `durable`, `ifChanged` and `signal`
with the same defaults as [`writeJson`](#writejson). Only the transformed
value is serialized, so preserve any fields you want to keep. With
`ifChanged: true`, changes in formatting count as changes to the file.
Read, parse, callback and serialization errors all stop the update before
the write.

```ts
import { createTempFs } from 'pwd-fs';

function decodeCount(value: unknown) {
  if (typeof value !== 'number') throw new TypeError('Expected a number');
  return value;
}

async function countBuilds() {
  await using files = await createTempFs();
  await files.writeJson('builds.json', 0);
  const increment = () => files.updateJson(
    'builds.json', decodeCount, count => count + 1, { atomic: true }
  );

  await Promise.all([increment(), increment()]);
  console.log(files.sync.readJson('builds.json', decodeCount)); // 2
}

countBuilds().catch(console.error);
```

#### Update Ordering

Async `update` and `updateJson` calls for the same resolved path run in
call order across disk contexts sharing one loaded copy of `pwd-fs`.
Each memory volume has its own queue shared by all its contexts. Each call
reads the file after the preceding call finishes, even if that call failed.
Different paths can proceed in parallel. A synchronous update or an update
started inside an update callback raises `ERR_FS_UPDATE_BUSY` if the target
path is busy.

The queue compares absolute path strings. Other spellings of the same file,
hard links, symbolic links, direct writes and other processes can bypass it.
[Atomic replacement](#atomic-writes) controls when readers see the new file.
To coordinate multiple processes, have every writer use the same
[`withLock()`](#withlock) resource around the entire read-modify-write operation.

Aborting `signal` removes a waiting call from the queue. Once a callback
starts, cancellation waits for it to settle. A cancellation before writing
leaves the file untouched. An ordinary write interrupted in progress can
leave partial data.

#### `withLock`

`withLock<T>(path: string, action: () => T, options?: LockOptions)`
→ `Promise<Awaited<T>>`

`sync.withLock<T>(path: string, action: () => T, options?: SyncLockOptions)`
→ `T`

Pass the **resource path**. For `runs.json`, the method creates a sibling
directory named `runs.json.lock` and holds it until `action` settles.
The resource can be missing, and [atomic replacement](#atomic-writes)
inside the callback keeps the lock in place.

```ts
import { createTempFs } from 'pwd-fs';

async function countRuns() {
  await using files = await createTempFs();
  const file = 'runs.json';

  function increment() {
    return files.withLock(file, async () => {
      const count = await files.readJsonIfExists(file, Number) ?? 0;
      await files.writeJson(file, count + 1, { atomic: true });
      return count + 1;
    }, { timeout: 3000 });
  }

  await Promise.all([increment(), increment()]);
  console.log(await files.readJson(file)); // 2
}

countRuns().catch(console.error);
```

```text
           Writer A                         Writer B
              |                                |
    Create runs.json.lock                      |
    Add owner marker                           |
              |                      Try to create the same name
              v                                |
     Read, change, write                 Already exists
              |                                |
              v                         Wait and retry
    Remove marker and lock                     |
                                               v
                                     Acquire lock and read
                                      Writer A's changes
```

| `LockOptions` | Default | Meaning |
| --- | --- | --- |
| `parents?: boolean` | `false` | Create missing parents before acquisition. They remain after release. |
| `timeout?: number` | `5000` | Maximum wait on contention in milliseconds. A non-negative safe integer. Zero tries once. |
| `retryInterval?: number` | `50` | Milliseconds between attempts, an integer from 1 through 2147483647. |
| `signal?: AbortSignal` | Omitted | Stop waiting or cancel before the callback starts. |

The callback runs once and its result reaches the caller after release.
Await all protected work inside it. Once it starts, the timeout and
signal cannot release the lock early. Pass the signal to individual
operations if they should stop too. `sync.withLock()` tries once, accepts
only `parents` and `signal`, and rejects a promise from its callback with
`TypeError`. Reentering the same lock from a callback raises `ERR_FS_LOCK_BUSY`.

All participating processes must use the same lock name. Ordinary writes
and alternate paths can bypass it. Memory contexts coordinate only inside
one volume. Acquisition order is unspecified. Callback errors trigger
cleanup, and completed file changes remain visible.

**After a crash**, a lock directory may remain. Waiting longer never
removes someone else's lock. Stop all participants and confirm that the
directory belongs to the abandoned operation before removing it.
See [lock ownership and recovery](https://github.com/Woodger-Inc/pwd-fs/blob/main/docs/standards.md#cooperative-locks).

### JSON Lines

Use [JSON Lines](https://jsonlines.org/) for logs, exported records and
replayable event streams. Each line contains one complete JSON value.

```text
  Iterable / AsyncIterable                     readJsonLines()
            |                                        ^
            v                                        |
  JSON.stringify(value)                       Optional decoder
            |                                        ^
            v                                        |
         Add LF                               JSON.parse(line)
            |                                        ^
            v                                        |
   writeJsonLines()   ----->  events.jsonl  ----->  Read one line
   appendJsonLines()
```

```ts
import { createTempFs } from 'pwd-fs';

async function record() {
  await using files = await createTempFs();
  const path = 'runs/events.jsonl';

  await files.writeJsonLines(path, [{ id: 1 }, { id: 2 }], {
    parents: true, atomic: true, flag: 'wx'
  });
  await files.appendJsonLines(path, [{ id: 3 }]);

  const ids = files.readJsonLines(path, (value, { lineNumber }) => {
    if (value && typeof value === 'object' && 'id' in value && typeof value.id === 'number') {
      return value.id;
    }
    throw new TypeError('Expected a numeric id on line ' + lineNumber);
  }, { maxLineBytes: 64 * 1024 });

  for await (const id of ids) console.log(id); // 1, 2, 3
}

record().catch(console.error);
```

#### `readJsonLines`

`readJsonLines(path: string, options?: JsonLinesReadOptions)`
→ `AsyncIterableIterator<unknown>` or `IterableIterator<unknown>` with `sync`

`readJsonLines<T>(path: string, decode: JsonLineDecoder<T>, options?: JsonLinesReadOptions)`
→ `AsyncIterableIterator<Awaited<T>>`

`sync.readJsonLines<T>(path: string, decode: SyncJsonLineDecoder<T>, options?: JsonLinesReadOptions)`
→ `IterableIterator<T>`

Opens on the first iteration. Accepts LF, CRLF and a complete final value
without a newline. An empty file yields no values. Blank lines, a byte order
mark, invalid UTF-8 or malformed JSON raise `SyntaxError` with the absolute
`path`, one-based `lineNumber` and original `cause`.

- The optional decoder receives the parsed value and a `JsonLineInfo` object
  with `path`, `lineNumber` and the original `line` without its line ending.
  Async iteration awaits each decoder. Decoder errors propagate unchanged.
- `maxLineBytes` is a positive safe integer. It limits each record in bytes,
  excluding LF or CRLF. The reader checks unfinished lines across blocks.
  Exceeding the limit raises `RangeError` with `path` and `lineNumber`.
  By default a single record can grow to the runtime's memory limits.
- `signal` requests cancellation between blocks and records. Breaking out
  of the loop closes the file.

#### `tailJsonLines`

`tailJsonLines(path: string, options?: TailOptions)` → `AsyncIterableIterator<unknown>`

`tailJsonLines<T>(path: string, decode: JsonLineDecoder<T>, options?: TailOptions)`
→ `AsyncIterableIterator<Awaited<T>>`

Uses the [`tail` options and rotation rules](#tail) and the strict UTF-8
parser from [`readJsonLines`](#readjsonlines). Only selected lines are parsed.
The decoder receives the original line, absolute path and a one-based
`lineNumber` relative to the selected suffix. Numbering restarts after a
detected truncation or replacement. Errors use the same numbering.

With `follow: true`, even a valid JSON value waits for a newline. For
example, writing `1` and then `2\n` yields the single number `12`.

```ts
import { createFs } from 'pwd-fs';

export async function followEvents(signal: AbortSignal) {
  const files = createFs('./recordings');
  const events = files.tailJsonLines('events.jsonl', (value, { lineNumber }) => {
    if (value && typeof value === 'object' && 'id' in value && typeof value.id === 'number') {
      return value.id;
    }
    throw new TypeError('Missing event id on line ' + lineNumber);
  }, { lines: 0, follow: true, maxLineBytes: 64 * 1024, signal });

  for await (const id of events) console.log(id); // number
}
```

#### `writeJsonLines`

`writeJsonLines(path: string, records: Iterable<unknown> | AsyncIterable<unknown>, options?: JsonLinesWriteOptions)`
→ `Promise<WriteResult>`

`sync.writeJsonLines(path: string, records: Iterable<unknown>, options?: JsonLinesWriteOptions)`
→ `WriteResult`

Writes each input value as compact UTF-8 JSON followed by LF. The writer
consumes the source once and waits for each write before requesting the
next value. Pass a single value in an array. For example, `['hello']`
writes one JSON string. Use [`write`](#write) for already encoded bytes.

Supports `parents`, `mode`, `signal`, `atomic`, `durable`, `flag` (`'w'` or `'wx'`) and
`ifChanged` from [write options](#write). Conditional writes require
`atomic: true` and the default replacement flag. See
[exclusive creation](#atomic-writes) to publish a complete new file.
An empty source writes an empty file.

Serialization failures such as a `bigint` or circular reference raise
`TypeError` with `path`, the input record's one-based `lineNumber` and
`cause`. Direct writes can leave a partial file. Atomic writes discard
incomplete output on failure.

#### `appendJsonLines`

`appendJsonLines(path: string, records: Iterable<unknown> | AsyncIterable<unknown>, options?: JsonLinesAppendOptions)`
→ `Promise<WriteResult>`

`sync.appendJsonLines(path: string, records: Iterable<unknown>, options?: JsonLinesAppendOptions)`
→ `WriteResult`

Uses the same encoding and input rules as `writeJsonLines`. Accepts
`parents`, `mode`, [`durable`](#durable-writes) and `signal`. Creates a missing
file. Before appending the first record to a nonempty file, it reads the
last byte and supplies a missing LF. This requires read access. Existing
records are left unvalidated. An empty source adds no bytes.

Appends are direct. A failure can leave earlier records in place. Coordinate
concurrent writers in the application to avoid interleaving records or
inserting extra separators.

Use finite batches when recording a long-running stream. With `durable: true`,
each successful call completes the synchronization steps for that batch.

```ts
import { createFs } from 'pwd-fs';

const files = createFs();
const batch = [{ id: 1 }, { id: 2 }];
files.appendJsonLines('logs/events.jsonl', batch, {
  parents: true,
  durable: true
}).catch(console.error);
```

```text
     Open for append
            |
            v
    Append all records ------> Readers can see new bytes
            |
            v
     Sync file once ---------> Failure can leave the batch visible
            |
            v
        Close file
            |
            v
  Sync directories (POSIX)
            |
            v
        'written'
```

If a [`WriteFinalizationError`](#writefinalizationerror) reports
`published: true`, replaying the batch can duplicate records.

### Directories and Copies

#### `findUp`

`findUp(name: string, options?: FindUpOptions)`
→ `Promise<string | undefined>` or `string | undefined` with `sync`

Searches `pwd` and its ancestors for a single name such as `'package.json'`
or `'.git'`. Returns the nearest matching absolute path. Only `ENOENT`
counts as a missing candidate. A search without a match returns `undefined`.

- `stopAt?: string` includes the last directory to check. It defaults to
  the [restricted root](#restricted-contexts) or the volume root.
  Pass an absolute path or an ancestor relative to `pwd`.
  A boundary outside the ancestor chain raises `RangeError`.
- `type?: EntryType` selects a file, directory, symlink or other entry.
  The check inspects the link itself, including when its target is missing.
- `signal?: AbortSignal` cancels the search between lookups.

```ts
import { createTempFs } from 'pwd-fs';

async function locate() {
  await using project = await createTempFs();
  await project.writeJson('package.json', { name: 'demo' });
  const src = project.at('packages/app/src');
  await src.mkdir();
  const file = await src.findUp('package.json', { type: 'file', stopAt: project.pwd });
  if (file) console.log(await src.readJson(file));
}

locate().catch(console.error);
```

#### `mkdir`

`mkdir(path?: string, options?: MkdirOptions)`
→ `Promise<void>` or `void` with `sync`

Creates the directory and any missing parents. The default path is `'.'`,
so `fs.at('build/output').mkdir()` creates the context directory itself.
An existing directory succeeds without changing its permissions. An existing
regular file at the requested path raises `EEXIST`.

The OS applies its normal creation permissions by default. On POSIX,
`MkdirOptions.umask` overrides the process mask for **every newly created directory**.
See [creation permissions](#creation-permissions).

#### `opendir`

`opendir(path?: string, options?: OpenDirOptions)`
→ `Promise<Dir>` or `Dir` with `sync`

Opens the selected directory (default `pwd`) for incremental reading.
Accepts Node.js directory options `encoding`, `bufferSize` and `recursive`.
Async iteration closes the handle on exit. Close it yourself when reading
entries manually, or use `using` with a blocking handle.

```ts
for await (const entry of await fs.opendir('src')) {
  if (entry.isFile()) console.log(entry.name);
}

using directory = fs.sync.opendir('src');
const first = directory.readSync(); // Dirent or null
```

#### `readdir`

| Call | `FileSystem` | `FileSystemSync` |
| --- | --- | --- |
| `readdir(path?: string, options?: { encoding?: BufferEncoding })` | `Promise<string[]>` | `string[]` |
| `readdir(path: string, options: { encoding: null })` | `Promise<Buffer[]>` | `Buffer[]` |

Lists immediate entry names, without their parent path. The default path is
`'.'` and the default encoding is `'utf8'`. Pass a `BufferEncoding` to
decode names, or `null` for raw bytes. When requesting bytes for the
context directory, pass `'.'` explicitly. An empty directory returns `[]`.

```ts
import { createFs } from 'pwd-fs';

const output = createFs('./output').sync;
output.mkdir();
output.write('report.txt', 'done');

const paths = output.readdir().map(name => output.resolve(name));
const rawNames: Buffer[] = output.readdir('.', { encoding: null });
console.log(paths, rawNames);
```

Use [`walk`](#walk) to visit descendants or inspect entry types.

#### `copyInto`

`copyInto(source: string, directory: Directory, options?: CopyOptions)`
→ `Promise<void>` or `void` with `sync`

Copies a file, directory tree or link into an existing directory. The
destination name is the source basename. `Directory` accepts a path string
or a `FileSystemPaths` object, including a `FileSystem` or `FileSystemSync`.
A string resolves against the source context. An object supplies its own `pwd`.

#### `copyTo`

`copyTo(source: string, destination: string, options?: CopyToOptions)`
→ `Promise<void>` or `void` with `sync`

Copies to the exact destination path. `CopyToOptions` extends `CopyOptions`
with `parents?: boolean`, which defaults to `false`. Set `parents: true` to
create missing parent directories. A skipped source leaves them untouched.
An existing directory at the destination counts as a collision, even when
the source is a directory.

| Call | Resulting path |
| --- | --- |
| `fs.copyInto('src/main.ts', 'dist')` | `dist/main.ts` |
| `fs.copyTo('src/main.ts', 'dist/app.ts')` | `dist/app.ts` |
| `fs.copyInto('src/assets', fs.at('dist'))` | `dist/assets/` |
| `fs.copyTo('src/assets', 'dist/static')` | `dist/static/` |

#### Copy Options

Both methods share `CopyOptions` and recurse into directories by default. An extra
`recursive` field in a shared options object cannot disable traversal or
the checks before replacement.

| Option | Default | Meaning |
| --- | --- | --- |
| `overwrite?: boolean` | `false` | An existing destination normally raises `EEXIST`. Set to `true` to replace the entire target entry. |
| `atomic?: boolean` | `false` | [Publish one complete file](#atomic-and-durable-copies) by hard link or rename. |
| `durable?: boolean` | `false` | Request [storage synchronization](#durable-writes) for one regular file. |
| `exclude?: readonly string[]` | Include all | Skip matching source paths and their subtrees before calling `filter` or following links. |
| `filter?: (source: string, destination: string) => boolean` | Include all | Receives absolute paths including the final name. Return `false` to skip an entry and its descendants. |
| `symlinks?: SymlinkPolicy` | `'preserve'` | Copy links as links, follow their targets or skip them. See [link policies](#symbolic-link-policies). |
| `umask?: number` | Process mask | On POSIX, apply this mask to each source entry's rwx bits. |
| `concurrency?: number` | `8` | Limit active branches across an asynchronous traversal. |
| `signal?: AbortSignal` | Omitted | Request cancellation of traversal. |

**Direct replacement removes the old target before copying.** When replacing
a directory, existing entries absent from the source disappear. A target
link is removed as an entry, leaving its referent in place. A missing
source or required destination parent raises `ENOENT`. Replacement respects
the protected directories described under [`remove`](#remove).

Exclusions match descendants relative to the source directory. The source
itself is matched by basename. Excluding the source skips the operation
before parent creation or replacement. For example, `exclude: ['**/cache',
'**/*.tmp']` skips directories named `cache` and files ending in `.tmp`.
See [exclusion patterns](#exclusion-patterns).

The filter must return a boolean synchronously, even for an asynchronous
copy. Returning `false` for the root skips the entire operation. With
`overwrite: true`, the library checks filters before deleting the target.
A filter that throws stops the operation. A later I/O failure can leave a
partially copied tree.

Copying onto the source, placing the target under the source, or replacing
an ancestor of the source raises `ERR_FS_PATH_OVERLAP`. The checks account
for directory links in the source and destination parents.

```ts
import { createFs, type CopyOptions } from 'pwd-fs';

async function copyAssets() {
  const project = createFs('./project');
  const dist = project.at('dist');
  await project.mkdir('src/assets');
  await project.write('src/assets/logo.svg', '<svg/>');
  await dist.mkdir();

  const options: CopyOptions = {
    filter: source => !source.endsWith('.tmp'),
    symlinks: 'skip',
    umask: 0o022,
    concurrency: 4
  };

  await project.copyInto('src/assets', dist, options);
  await project.copyTo('src/assets/logo.svg', 'dist/icon.svg', options);
  console.log(await dist.readdir()); // assets and icon.svg
}

copyAssets().catch(console.error);
```

#### Atomic and Durable Copies

Use `atomic: true` with `copyTo` or `copyInto` to publish a complete file.
The synchronous methods accept the same options. The temporary file lives
beside the destination, so the source can be on another filesystem.

```ts
import { createTempFs } from 'pwd-fs';

async function publishBuild() {
  await using files = await createTempFs();
  await files.write('build/app.js', 'export const version = 2;', { parents: true });
  await files.write('production/app.js', 'export const version = 1;', { parents: true });

  await files.copyTo('build/app.js', 'production/app.js', {
    atomic: true,
    overwrite: true,
    durable: true
  });

  console.log(await files.read('production/app.js')); // export const version = 2;
}

publishBuild().catch(console.error);
```

```text
             Source file
                  |
                  v
       Copy blocks to a sibling
                  |
                  v
       Apply copy permissions
         Sync if durable
           Close file
                  |
                  v
             overwrite?
          +-------+-------+
          |               |
        false            true
          |               |
          v               v
    Link exclusively    Rename over
    Remove temp name    destination
          |               |
          +-------+-------+
                  v
      Sync directories if durable
                 (POSIX)
```

- With `overwrite: false`, an existing or concurrently created destination
  raises `EEXIST`. Exclusive publication requires hard link support.
- With `overwrite: true`, atomic replacement accepts a missing destination
  or a regular file. A destination link or directory raises
  `ERR_FS_ATOMIC_TARGET`. Copies use the [source permissions](#creation-permissions)
  even when replacing a file. Other hard links keep the old contents.
- On failure or cancellation before publication, the library attempts to
  remove the temporary file and leaves the destination untouched. New parent
  directories can remain. Concurrent source edits can affect the copied bytes.

Enabling either option requires a regular source file. Directories, special
files and preserved symbolic links raise `ENOTSUP`. Use `symlinks: 'follow'`
to copy a link's regular target or `'skip'` to leave it out. Memory volumes
support atomic copies and reject `durable: true` with `ENOTSUP`.

With `durable: true` alone, the copy writes directly to the destination.
Readers can see partial data and a failed copy can leave an incomplete file.
For an atomic, durable copy, a file sync failure leaves the old file in place.
A directory sync failure happens after publication. Check
[`WriteFinalizationError.published`](#writefinalizationerror) before retrying.

#### Creation Permissions

On POSIX, `mkdir` requests `0o777`. Both copy methods request the source
entry's nine rwx bits for each regular file and directory. By default the
OS applies the process umask and any filesystem creation rules, including
inherited ACLs. A private file stays private and executable bits survive
when the mask permits them. The library leaves the process umask unchanged.

An explicit `umask` overrides the process mask for these entries. The
result is `0o777 & ~umask` for `mkdir` and `source.mode & 0o777 & ~umask`
for copies. Even an explicit `0o000` cannot grant rwx bits missing from
the source. Directory permissions are finalized after copying children.

| Mask | New directory | Copy of `0o600` | Copy of `0o755` |
| --- | --- | --- | --- |
| `0o000` | `0o777` | `0o600` | `0o755` |
| `0o022` | `0o755` | `0o600` | `0o755` |
| `0o077` | `0o700` | `0o600` | `0o700` |

Copies do not promise to preserve ownership, ACLs or special mode bits.
Windows uses native file permissions and has no equivalent POSIX rwx guarantee.

For [`write`](#write) and [`writeJson`](#writejson), specify the creation
`mode` directly. The process umask applies to those operations and to parent
directories created with `parents: true`, including by `copyTo`. The copy
`umask` option applies only to the copied tree.

#### `rename`

`rename(source: string, destination: string)`
→ `Promise<void>` or `void` with `sync`

Moves or renames an entry using the exact destination path. The destination
parent must exist. The underlying filesystem determines whether an existing
destination can be replaced. A move across filesystems can fail with
`EXDEV`. Use [`move`](#move) to support moves across filesystems.

#### `move`

`move(source: string, destination: string, options?: MoveOptions)`
→ `Promise<void>` or `void` with `sync`

Moves a file, directory or symbolic link to an exact destination path.
Both endpoints are checked for overlap and [protected paths](#remove).
The default requires an existing parent and an unused destination.

```ts
import { createTempFs } from 'pwd-fs';

async function archive() {
  await using files = await createTempFs();
  await files.write('log.txt', 'Complete');
  await files.move('log.txt', 'archive/log.txt', { parents: true });
  console.log(await files.read('archive/log.txt')); // Complete
}

archive().catch(console.error);
```

- `parents: true` creates missing destination parents. They can remain
  after a failure.
- `overwrite: true` permits replacement where native `rename` supports it.
  Directories are never merged. Two names for the same file raise `EEXIST`.
  The existence check and rename are separate, so coordinate concurrent writers.
- `signal` and `concurrency` control the cross-device traversal. Cancellation
  is checked before publication. After publication, source cleanup runs to
  completion or reports its own failure.

```text
                        rename()
                            |
                     +------+------+
                     |             |
                  Success        EXDEV
                     |             |
                     v             v
                    Done     Stage beside target
                                   |
                             Recheck source
                                   |
                             Publish by rename
                                   |
                             Remove copied entries
```

Only `EXDEV` starts the copy. The fallback needs space for the entire
source on the destination filesystem. It preserves link text and POSIX
rwx bits. It does not preserve hard link relationships, ownership, ACLs
or timestamps. Special files are rejected. Keep the source stable during
the move. A detected change before publication raises `ERR_FS_MOVE_CHANGED`.

A cross-device move is not atomic as a whole. If cleanup fails after
publication, `ERR_FS_MOVE_INCOMPLETE` includes `path`, `dest` and the
original `cause`. The destination is complete and part or all of the
source may remain. Inspect both paths before retrying.

#### `remove`

`remove(path: string, options?: RemoveOptions)`
→ `Promise<void>` or `void` with `sync`

Deletes a file, symbolic link or empty directory. Removing a link leaves
its target in place. A non-empty directory requires `recursive: true`.

| `RemoveOptions` | Default | Meaning |
| --- | --- | --- |
| `recursive?: boolean` | `false` | Remove the directory's descendants before deleting the directory. |
| `force?: boolean` | `false` | Ignore `ENOENT` for missing entries. Other errors propagate. |

Use `await fs.remove('build', { recursive: true, force: true })` to remove
a generated tree that may be absent. Removing `pwd`, any of its ancestors
or a filesystem root raises `ERR_FS_PROTECTED_PATH`. The check covers
normalized paths and aliases through directory links. Neither option
disables it. A [restricted context](#restricted-contexts) also checks `root`.

#### `emptyDir`

`emptyDir(path: string, options?: TraversalOptions)`
→ `Promise<void>` or `void` with `sync`

Deletes all children and keeps the directory. An empty directory succeeds.
`emptyDir('.')` clears the current context. Ancestors and filesystem roots
remain protected.
A missing path raises `ENOENT`. A file or a symbolic link at the starting
path raises `ENOTDIR`, even if the link points to a directory.

Both deletion methods accept [`TraversalOptions`](#concurrency-and-cancellation).
They remove links encountered inside a directory without following them.

```ts
import { createTempFs } from 'pwd-fs';

async function cleanScratchDirectory() {
  await using fs = await createTempFs();
  await fs.mkdir('cache');
  await fs.write('cache/draft', 'data');
  await fs.rename('cache/draft', 'cache/result');
  await fs.emptyDir('cache');
  console.log(await fs.readdir('cache')); // []
  await fs.remove('cache');
  console.log(await fs.exists('cache'));  // false
}

cleanScratchDirectory().catch(console.error);
```

### Metadata and Links

#### `exists`

`exists(path: string)` → `Promise<boolean>` or `boolean` with `sync`

Checks whether a path resolves to an existing target. Returns `false`
only for `ENOENT`, including a dangling symbolic link. Access errors,
invalid arguments and other failures propagate. To inspect the link
itself, use [`lstat`](#lstat).

#### `access`

`access(path: string, mode?: AccessMode)`
→ `Promise<void>` or `void` with `sync`

Checks one access mode for the current process. Success has no return
value. A failed check raises a filesystem error such as `EACCES` or
`ENOENT`. An unknown mode raises `TypeError`.

| `AccessMode` | Check |
| --- | --- |
| `'e'` (default) | The target exists. |
| `'r'` | The process can read the target. |
| `'w'` | The process can write to the target. |
| `'x'` | The process can execute a file or search a directory. On Windows this checks existence. |

See the [Node.js access constants](https://nodejs.org/docs/latest-v24.x/api/fs.html#file-access-constants).
For example, `await fs.access('report.txt', 'r')` checks readability.
Permissions can change after a successful check. If your next step is to
read or write a file, handle failures of the operation itself.

#### `stat`

`stat(path: string)` → `Promise<Stats>` or `Stats` with `sync`

Returns the target's `Stats` from `node:fs`. Follows symbolic links.
A dangling link raises `ENOENT`. Use `stats.isFile()` and
`stats.isDirectory()` to identify the target, `stats.size` for its size
in bytes and [`bitmask(stats.mode)`](#bitmask) for its permission bits.

#### `statIfExists`

`statIfExists(path: string)` → `Promise<Stats | undefined>` or `Stats | undefined` with `sync`

Follows links like [`stat`](#stat). Returns `undefined` only for `ENOENT`,
including a missing link target. Other filesystem errors propagate.

#### `size`

`size(path: string)` → `Promise<number>` or `number` with `sync`

Returns [`stat(path)`](#stat)'s size in bytes. Follows symbolic links.
A missing target raises `ENOENT`. Directory sizes depend on the filesystem.
Use [`directorySize`](#directorysize) to sum the files inside a directory.

#### `directorySize`

`directorySize(path?: string, options?: ScanOptions)`
→ `Promise<number>` or `number` with `sync`

Recursively sums the logical lengths of regular files using metadata alone.
Each independent copy contributes its full size. Multiple hard links to the
same file count once. Sparse files and compression can make the space used
on disk differ from this total. An empty directory returns `0`.

```text
assets/                         Bytes counted
  +-- logo.svg                        6
  +-- second.svg  (hard link)         0
  +-- shortcut.svg -> logo.svg        0
  +-- backup/
  |     +-- logo.svg  (copy)          6
  +-- index.txt                       4
  +-- cache/      (excluded)          0
                                     --
  directorySize('assets', ...)       16
```

Both `directorySize` and [`findDuplicates`](#findduplicates) default to `'.'`.
They skip symbolic links and special files. A file or symbolic link at
the scan root raises `ENOTDIR`. A missing root raises `ENOENT`.
`exclude` patterns match paths relative to the selected directory. Matching
directories are skipped with their contents. Both methods accept
[`signal` and `concurrency`](#concurrency-and-cancellation) and raise
`RangeError` if a returned byte count would exceed `Number.MAX_SAFE_INTEGER`.

#### `findDuplicates`

`findDuplicates(path?: string, options?: FindDuplicatesOptions)`
→ `Promise<readonly DuplicateGroup[]>` or `readonly DuplicateGroup[]` with `sync`

Returns one group per set of two or more distinct files with identical
bytes. Each `DuplicateGroup` contains the `size` of one file in bytes and
the `paths` of all copies. As with [`walk`](#walk), paths are relative to
`pwd` and can be passed to `read` or `stat`. Paths outside `pwd` can
contain `..` or be absolute on another Windows drive.

Paths use native separators and sort in JavaScript code unit order.
Groups sort by their first path. For hard links, only the first included
name in that order appears. A scan with no duplicates returns `[]`.

`FindDuplicatesOptions` extends `ScanOptions` with `minSize`, an inclusive
minimum in bytes. It defaults to `0`, so empty files qualify. Pass a
non-negative safe integer. Other values raise `RangeError`.

```text
       Regular files after exclusions
                     |
                     v
        Count hard links once
          and apply minSize
                     |
                     v
              Group by size  ------> Skip unique sizes
                     |
                     v
             Group by SHA-256 -----> Skip unique digests
                     |
                     v
           Compare bytes in blocks
                     |
                     v
          Sorted duplicate groups
```

```ts
import { createMemoryFs } from 'pwd-fs';

async function inspectAssets() {
  const files = createMemoryFs({
    'assets/logo.svg': '<svg/>',
    'assets/backup/logo.svg': '<svg/>',
    'assets/index.txt': 'list',
    'assets/cache/draft.svg': '<svg/>'
  });
  await files.link('assets/logo.svg', 'assets/second.svg');
  await files.symlink('assets/logo.svg', 'assets/shortcut.svg');

  const options = { exclude: ['cache'], concurrency: 4 };
  console.log(await files.directorySize('assets', options)); // 16
  const groups = await files.findDuplicates('assets', { ...options, minSize: 4 });
  for (const { size, paths } of groups) console.log(size, paths);
  // On POSIX this prints 6 [ 'assets/backup/logo.svg', 'assets/logo.svg' ]
}

inspectAssets().catch(console.error);
```

The search keeps file metadata in memory. [Hashing](#hash) and
[byte comparison](#equals) read in blocks under the same concurrency limit.
Both scans are read-only and observe the tree over time. A concurrent
change can affect the result or cause a filesystem error. Recheck files
before acting on a report.

#### `planDeduplication`

`planDeduplication(path: string, options: DeduplicationOptions)`
→ `Promise<DeduplicationPlan>` or `DeduplicationPlanSync` with `sync`

Previews which byte-identical copies could share one file. Pass `'.'` to
scan the current directory. The preview leaves all names and contents
intact. Only `plan.apply()` changes the directory.

**Hard links share contents and metadata.** An append, in-place write or
permission change through any linked name affects all of them. Use this
operation for files that can safely share future edits. Use
[`findDuplicates()`](#findduplicates) to inspect independent copies.

```ts
import { createMemoryFs } from 'pwd-fs';

async function shareAssets() {
  const files = createMemoryFs({
    'assets/logo.svg': '<svg/>',
    'assets/archive.svg': '<svg/>',
    'assets/cache/preview.svg': '<svg/>'
  });
  const plan = await files.planDeduplication('assets', {
    strategy: 'hardlink',
    minSize: 1,
    exclude: ['cache']
  });

  console.log(plan.changes);
  console.log(plan.reclaimableBytes); // 6
  const result = await plan.apply();
  console.log(result.applied.length); // 1

  await files.append('assets/logo.svg', '\n');
  console.log(await files.size('assets/archive.svg')); // 7
  console.log(await files.size('assets/cache/preview.svg')); // 6
}

shareAssets().catch(console.error);
```

`DeduplicationOptions` requires `strategy: 'hardlink'`. Omitting the strategy
or providing another value raises `TypeError`. The other options are the
same as for `findDuplicates`. The inclusive `minSize` defaults to `0`,
`exclude` patterns are relative to the scan directory, `concurrency` limits
the asynchronous search and `signal` covers both planning and application.

The search skips symbolic links, special files and files with multiple hard
links, including links outside the scan. Within each device, files must have
matching owner, group and mode as reported by Node.js. The first path in
each compatible group in JavaScript code unit order becomes the source.

| Preview field | Meaning |
| --- | --- |
| `changes` | Frozen list of `DeduplicationChange` entries. Each entry has `source` and `destination` relative to `pwd` and `size` in bytes. |
| `reclaimableBytes` | Sum of the logical lengths of the copies to replace. Actual disk savings depend on the filesystem and open handles. |

```text
            planDeduplication()
                     |
                     v
         Filter compatible files
         Compare size, hash, bytes
                     |
                     v
           Review frozen changes
                     |
                plan.apply()
                     |
                     v
       Recheck all planned files ----> Stale plan stops here
                     |
                     v
           For each replacement
                     |
                     v
        Create a temporary hard link
                     |
                     v
        Compare bytes and recheck ----> Discard link on failure
                     |
                     v
         Rename over destination
                     |
                     v
         Record completed change
```

`apply()` returns `Promise<DeduplicationResult>` or `DeduplicationResult`
with `sync`. Its `applied` list contains the completed changes. Each plan
allows one attempt, including cancellation or failure. A second attempt
or a stale preview raises `ERR_FS_STALE_PLAN`. Unrelated files can change
between preview and application.

Each rename publishes one replacement on filesystems with atomic rename.
If a later step fails, `ERR_FS_DEDUPLICATION_INCOMPLETE` includes `applied`
and the original `cause`. Completed replacements remain in place. Review
the current files before preparing a fresh plan.

Keep other writers out of the tree during application. A path can change
between the final check and rename. The destination loses its own metadata,
including modification time, ACLs and extended attributes. The preview only
checks the ownership and permission fields exposed by Node.js. See the
[platform guarantees](https://github.com/Woodger-Inc/pwd-fs/blob/main/docs/standards.md#hard-link-deduplication).

#### `sameFile`

`sameFile(left: string, right: string)` → `Promise<boolean>` or `boolean` with `sync`

Follows symbolic links and compares device and inode numbers using bigint
statistics. Hard links to one file return `true`. Separate copies with
identical bytes return `false`. Use [`equals`](#equals) to compare contents.
A missing target on either side returns `false`. Other errors propagate.

#### `isFile`

`isFile(path: string)` → `Promise<boolean>` or `boolean` with `sync`

Returns `true` for a regular file or a link to one. A missing target or
another file type returns `false`. Other filesystem errors propagate.

#### `isDirectory`

`isDirectory(path: string)` → `Promise<boolean>` or `boolean` with `sync`

Returns `true` for a directory or a link to one. A missing target or
another file type returns `false`. Other filesystem errors propagate.

#### `lstat`

`lstat(path: string)` → `Promise<Stats>` or `Stats` with `sync`

Inspects the final directory entry itself. For a symbolic link,
`stats.isSymbolicLink()` is `true` even if the link's target is missing.
A missing entry still raises `ENOENT`.

#### `lstatIfExists`

`lstatIfExists(path: string)` → `Promise<Stats | undefined>` or `Stats | undefined` with `sync`

Returns the same metadata as [`lstat`](#lstat), including for a dangling
link. Only a missing entry (`ENOENT`) returns `undefined`.

#### `isSymlink`

`isSymlink(path: string)` → `Promise<boolean>` or `boolean` with `sync`

Returns `true` for a symbolic link even when its target is missing.
A missing entry or another file type returns `false`.

#### `statfs`

`statfs(path?: string)` → `Promise<StatsFs>` or `StatsFs` with `sync`

On disk, returns native filesystem statistics for the selected path, defaulting
to `pwd`. Multiply `bavail` by `bsize` to estimate available bytes for
the caller. The result describes the filesystem containing the path.
Memory volumes report simulated capacity.

#### `link`

`link(existingPath: string, newPath: string)` → `Promise<void>` or `void` with `sync`

Creates a hard link on the same filesystem. The new name must be unused
and its parent must exist. Direct changes to the file are visible through
both names. [Atomic replacement](#atomic-writes) changes only the selected name.

#### `truncate`

`truncate(path: string, length?: number)` → `Promise<void>` or `void` with `sync`

Sets the length of an existing file in bytes. Omitting `length` empties
the file. Shortening discards trailing bytes and extending adds zero bytes.

#### `utimes`

`utimes(path: string, atime: TimeLike, mtime: TimeLike)`
→ `Promise<void>` or `void` with `sync`

Sets access and modification times. Each value accepts a `Date`, a number
of seconds since the Unix epoch or a numeric string. Filesystem timestamp
precision varies.

```ts
import { createTempFs } from 'pwd-fs';

async function editFile() {
  await using files = await createTempFs();
  await files.write('data', 'abcdef');
  await files.link('data', 'alias');
  await files.truncate('alias', 3);
  await files.utimes('data', new Date(), new Date());
  console.log(await files.read('data')); // abc
  const { bavail, bsize } = await files.statfs();
  console.log(bavail * bsize);
}

editFile().catch(console.error);
```

#### `lutimes`

`lutimes(path: string, atime: TimeLike, mtime: TimeLike)`
→ `Promise<void>` or `void` with `sync`

Accepts the same timestamps as [`utimes`](#utimes). Sets them on the final
entry itself, leaving a symbolic link's target untouched. Filesystem errors
propagate when link timestamps cannot be changed.

#### `symlink`

`symlink(target: string, path: string)`
→ `Promise<void>` or `void` with `sync`

Creates a link at the **second** path. Both arguments resolve against
`pwd`, so a relative target is stored as an absolute path. The link's
parent directory must exist. An existing entry at `path` raises `EEXIST`.

On POSIX the target may be missing. On Windows the library checks the
target first to choose a junction for a directory or a file link for a file.

#### `readlink`

`readlink(path: string, options?: { encoding?: BufferEncoding })`
→ `Promise<string>` or `string` with `sync`

Reads the target text stored in a symbolic link. The default encoding is
`'utf8'`. An existing link created by another tool may store a relative
target. Reading that text still works if the target has disappeared.

#### `realpath`

`realpath(path: string, options?: { encoding?: BufferEncoding })`
→ `Promise<string>` or `string` with `sync`

Follows symbolic links and returns the canonical absolute path. The default
encoding is `'utf8'`. A missing target raises `ENOENT`.

```ts
import { createFs } from 'pwd-fs';

async function inspectLink() {
  const fs = createFs('./link-example');
  await fs.mkdir('links');
  await fs.write('original.txt', 'data');
  await fs.symlink('original.txt', 'links/current');

  console.log((await fs.lstat('links/current')).isSymbolicLink()); // true
  console.log((await fs.stat('links/current')).isFile());          // true
  console.log(await fs.readlink('links/current')); // stored target
  console.log(await fs.realpath('links/current')); // canonical target
  await fs.remove('links/current');
}

inspectLink().catch(console.error);
```

### Permissions and Ownership

#### `chmod`

`chmod(path: string, mode: number, options?: PermissionOptions)`
→ `Promise<void>` or `void` with `sync`

Sets the numeric mode. For example, `await fs.chmod('build.sh', 0o750)`
makes a script executable by its owner and group on POSIX. With
`recursive: true`, every selected file and directory receives the
**same mode**. Children are processed before their parents. Choose a mode
that allows directory traversal where needed.

#### `chown`

`chown(path: string, options?: ChownOptions)`
→ `Promise<void>` or `void` with `sync`

Sets the numeric owner ID (`uid`), group ID (`gid`), or both. Each omitted
ID retains that entry's current value, even when a tree contains several
owners or groups. Zero is a valid ID. On Windows this method only checks
that the named entry exists.

For example, `await fs.chown('uploads', { gid: 1001, recursive: true })`
changes the group of the directory and its descendants on POSIX while
keeping each entry's owner. The caller must have permission to assign that
group.

#### Permission Options

| Option | Applies to | Default | Meaning |
| --- | --- | --- | --- |
| `recursive?: boolean` | Both | `false` | Also process descendants of a directory. |
| `symlinks?: 'skip'` or `'follow'` | Both | `'skip'` for recursive changes, `'follow'` otherwise | Skip the link or apply changes to its target. |
| `concurrency?: number` | Both | `8` | Maximum number of active asynchronous branches. |
| `signal?: AbortSignal` | Both | Omitted | Request cancellation. |
| `uid?: number` | `chown` | Current owner | Set the user ID. |
| `gid?: number` | `chown` | Current group | Set the group ID. |

`PermissionOptions` extends [`TraversalOptions`](#concurrency-and-cancellation).
`ChownOptions` adds `uid` and `gid`. Neither method accepts `'preserve'`
for `symlinks`.

#### `lchown`

`lchown(path: string, options?: Pick<ChownOptions, 'uid' | 'gid'>)`
→ `Promise<void>` or `void` with `sync`

Changes ownership of one entry, including a dangling symbolic link.
Omitted IDs keep their current values. Windows only checks that the
entry exists.

#### `bitmask`

`bitmask(mode: number)` → `number`

A named export that extracts the nine rwx bits from a numeric file mode.
File type and special bits are discarded. Passing a non-number raises
`TypeError`. The helper performs no filesystem I/O.

```ts
import { bitmask, createFs } from 'pwd-fs';

const fs = createFs();
console.log(bitmask(0o100640).toString(8)); // 640
console.log(bitmask(fs.sync.stat('.').mode).toString(8));
```

### Directory Snapshots and Synchronization

Use a directory context as the root for these operations. They record
links themselves and require real directories at the roots. A source
and destination must be separate trees. By default, the directory
argument for a scan is `'.'`.

```text
    Source tree          Destination tree
         |                       |
         v                       v
     snapshot()              snapshot()
         |                       |
         +-----------+-----------+
                     |
                     v
                   diff()
                     |
          +----------+----------+
          |                     |
          v                     v
     planChanges()           syncTo()
     Inspect changes     Apply immediately
          |
          v
      plan.apply()
    Recheck and apply
```

`ScanOptions` accepts `exclude` patterns relative to the selected root
and the [traversal controls](#concurrency-and-cancellation) `signal` and
`concurrency`. Scans keep one record per selected entry in memory and
read file contents in blocks when hashing. A scan observes entries over
time. Concurrent changes can affect the result.

#### `snapshot`

`snapshot(path?: string, options?: SnapshotOptions)`
→ `Promise<DirectorySnapshot>` or `DirectorySnapshot` with `sync`

Returns a frozen listing with the absolute `root` and sorted `entries`.
Each `SnapshotEntry` has a native `path` relative to the selected root
and a `type`. Directories and special entries are listed by name and
type. Links include their stored `target`. Files include `size` in bytes
and `mtimeMs`. Set `hash: true` in addition to `ScanOptions` to record
each file's SHA-256 digest in `hash`.

#### `diff`

`diff(before: DirectorySnapshot, after: DirectorySnapshot)`
→ `readonly SnapshotChange[]` immediately on both interfaces

Compares previously captured entries by relative path, even if the
original directories no longer exist. Each change has a `path` and a
`type` of `'added'`, `'removed'`, `'modified'` or `'typeChanged'`.
Two hashed file entries compare by size and digest. Otherwise the
comparison uses size and modification time, which can miss edits.
Links compare by target text. Directory timestamps and permissions
are outside the comparison.

```ts
import { createTempFs } from 'pwd-fs';

async function changes() {
  await using files = await createTempFs();
  const before = await files.snapshot('.', { hash: true });
  await files.write('index.txt', 'hello');
  const after = await files.snapshot('.', { hash: true });
  console.log(files.diff(before, after)); // [{ path: 'index.txt', type: 'added' }]
}

changes().catch(console.error);
```

#### `manifest`

`manifest(path?: string, options?: ScanOptions)`
→ `Promise<Manifest>` or `Manifest` with `sync`

Builds a JSON-compatible listing with `version: 1`, `algorithm: 'sha256'`
and sorted `entries`. Paths use `/` on every platform. Each file includes
its byte size and SHA-256 digest. Empty directories and symbolic link
targets are included. Timestamps and the absolute root are omitted, so
identical trees can produce identical JSON. Special entries raise `ENOTSUP`.

#### `verify`

`verify(expected: unknown, path?: string, options?: ScanOptions)`
→ `Promise<VerificationResult>` or `VerificationResult` with `sync`

Validates a manifest and compares it with a fresh scan. Pass the same
exclusions used during generation. A mismatch returns `valid: false`
with sorted `missing`, `unexpected` and `modified` path arrays. Type changes
count as modifications. Invalid manifests, duplicate paths and unsupported
versions raise `TypeError`. Filesystem errors propagate.

```ts
import { createTempFs } from 'pwd-fs';

async function verifyBuild() {
  await using files = await createTempFs();
  await files.write('dist/app.js', 'run()', { parents: true });
  await files.writeJson('build.json', await files.manifest('dist'));
  await files.write('dist/app.js', 'changed()');
  const report = await files.verify(await files.readJson('build.json'), 'dist');
  console.log(report.modified); // ['app.js']
}

verifyBuild().catch(console.error);
```

Keep the manifest outside the scanned tree or exclude it. Verification
reads the selected directory independently of the supplied paths. Use
a trusted reference manifest to check the contents of an artifact.

#### `planChanges`

`planChanges(destination: Directory, options?: SyncOptions)`
→ `Promise<SyncPlan>` or `SyncPlanSync` with `sync`

Compares `pwd` to a destination path or context without writing to either.
Pass a sibling context or an absolute path. A relative destination resolves
against the source `pwd`. Overlap, including through parent links, raises
`ERR_FS_PATH_OVERLAP`.

The preview exposes a frozen `changes` array in application order. Each
`SyncChange` contains `type` (`'create'`, `'update'` or `'remove'`), `path`
relative to the destination and `entryType`. Creating a missing destination
uses `path: '.'`. Call `await plan.apply()` or `plan.apply()` on a synchronous
plan. Applying a plan rechecks both trees and consumes the plan once.
A changed listing or a second attempt raises `ERR_FS_STALE_PLAN`.

```ts
import { createTempFs } from 'pwd-fs';

async function publish() {
  await using files = await createTempFs();
  const src = files.at('src');
  const dest = files.at('dist');
  await src.mkdir();
  await src.write('app.js', 'run()');
  const plan = await src.planChanges(dest, { exclude: ['**/*.tmp'] });
  console.log(plan.changes.map(change => change.path)); // ['.', 'app.js']
  await plan.apply();
  console.log((await src.syncTo(dest)).applied.length); // 0
}

publish().catch(console.error);
```

#### `syncTo`

`syncTo(destination: Directory, options?: SyncOptions)`
→ `Promise<SyncResult>` or `SyncResult` with `sync`

Plans and applies immediately. Both this call and `plan.apply()` return
`{ applied }` with completed changes. Comparison uses hashes and link
text. Unchanged entries keep their timestamps and file identities.

| `SyncOptions` | Behavior |
| --- | --- |
| `prune?: boolean` | Defaults to `false`. Set to `true` to remove destination-only entries and allow changes of entry type. |
| `exclude?: readonly string[]` | Skip matches on both sides. Pruning preserves excluded entries and their ancestors. |
| `signal?: AbortSignal` | Request cancellation between operations. |
| `concurrency?: number` | Limit scanning work. Changes are applied serially. |

A type conflict without pruning, or a replacement that would remove an
excluded descendant, raises `ERR_FS_SYNC_CONFLICT`. A type change appears
as removal followed by creation. Files are staged and checked before
publication. Pruning removes children before parents without recursive
deletion. Synchronization copies data and link text. It does not mirror
ownership, timestamps or permission changes.

Coordinate concurrent writers. There is no tree-wide lock or rollback.
If a step fails after changes were made, `ERR_FS_SYNC_INCOMPLETE` includes
`applied` and the original `cause`. Inspect them and create a fresh plan
to resume.

### Batch Operations

#### `batch`

`batch(build: (b: Batch) => void | PromiseLike<void>, options?: BatchOptions)`
→ `Promise<BatchPlan>`

`sync.batch(build: (b: Batch) => void, options?: BatchOptions)` → `BatchPlanSync`

Use a batch to review a sequence of changes before publishing them.
The callback runs once. Each call on `b` records an operation and returns
immediately. The preview evaluates the calls in order, so a copy can use
a file created by an earlier write. The original context still sees the
current files until you call `apply()`.

```ts
import { createMemoryFs } from 'pwd-fs';

async function publish() {
  const files = createMemoryFs();
  const plan = await files.batch(b => {
    b.mkdir('dist');
    b.write('dist/app.js', 'export const version = 1;');
    b.copyTo('dist/app.js', 'backup/app.js', { parents: true });
    b.writeJson('dist/build.json', { version: 1 });
  });

  console.table(plan.changes);
  console.log(await files.exists('dist')); // false
  const result = await plan.apply();
  console.log(result.applied.length); // 4
  console.log(await files.equals('dist/app.js', 'backup/app.js')); // true
}

publish().catch(console.error);
```

```text
          batch(build)
               |
               v
       Record calls once
               |
               v
      Read affected paths
               |
               v
    Preview in callback order
    Each step sees earlier steps
               |
               v
         plan.changes  --------> Stop here to leave files unchanged
               |
          plan.apply()
               |
               v
        Recheck inputs --------> Stale plan, no writes
               |
               v
       Apply one step  <----+
               |           |
               +-----------+ More steps
               |
               v
         result.applied
```

The recorder supports these operations on disk and in memory.

| Call | Options and behavior |
| --- | --- |
| `b.mkdir(path?, options?)` | Creates missing parents. Accepts `umask`. The path defaults to `'.'`. |
| `b.write(path, data, options?)` | Captures a string or a copy of a `Uint8Array`. Accepts `encoding`, `mode`, `parents` and `ifChanged`. |
| `b.writeJson(path, value, options?)` | Serializes once as UTF-8. Accepts `spaces`, `mode`, `parents` and `ifChanged`. |
| `b.copyTo(source, destination, options?)` | Copies to an exact path. Accepts `parents`, `overwrite` and `umask`. |
| `b.copyInto(source, directory, options?)` | Preserves the basename. Accepts `overwrite` and `umask`. The directory may be a context on the same volume. |
| `b.move(source, destination, options?)` | Moves to an exact path. Accepts `parents` and `overwrite`. |
| `b.remove(path, options?)` | Accepts `recursive` and `force`. Both default to `false`. |
| `b.emptyDir(path)` | Removes the contents and keeps the directory. The usual [path protections](#remove) apply. |

Writes use [atomic replacement](#atomic-writes). For one-shot sources
use [streaming writes](#streaming-writes) outside the batch. Copies preserve
links. A link can be copied, moved or removed as an entry. Traversing a
link in a parent directory below the context raises `ENOTSUP`. As with the
individual methods, `parents`, `ifChanged` and `overwrite` default to `false`.

An async callback can await other work before recording more calls.
`sync.batch()` requires a synchronous callback. The recorder expires when
the callback finishes. Only calls on the recorder participate in the plan.
Direct calls to `files` inside the callback take effect immediately.

**Preview.** The frozen `changes` array contains one `BatchChange` per effective
call. Each change has the original zero-based `index`, method name in `type`,
destination or affected `path`, and `effect` (`create`, `replace`, `remove`
or `empty`). Copies and moves include `source`. Paths are relative to `pwd`.
Implicit parents and recursive descendants belong to the same step.
Existing directories, already empty directories, missing entries with
`force` and identical writes with `ifChanged` produce no change.

**Application.** `await plan.apply()` returns a `BatchResult` with the
completed changes in `applied`. Use `plan.apply()` directly for a synchronous
plan. The plan rechecks affected paths, file contents and link text.
Reusing a plan or changing its inputs before application raises
`ERR_FS_STALE_PLAN`. Unrelated siblings can change independently.

**Cancellation and failures.** Pass `{ signal }` as the second argument
to `batch()` to cancel planning or application. Steps run serially without
a filesystem lock or rollback. A failure before the first completed step
propagates the original error. Later failures raise `ERR_FS_BATCH_INCOMPLETE`
with `applied`, the `failed` change and the original `cause`. A failed step
can leave partial work such as newly created parents. Inspect the actual
tree before preparing another batch.

### Traversal

#### `walk`

`walk(path?: string, options?: WalkOptions)`
→ `AsyncIterableIterator<WalkEntry>` or `IterableIterator<WalkEntry>` with `sync`

Yields descendants depth first, starting at `'.'` by default. The starting
directory is excluded. A directory is yielded before its children, and
siblings follow filesystem order. The iterator reads one directory listing
at a time as iteration advances. Stop early with `break`.

| `WalkOptions` | Default | Meaning |
| --- | --- | --- |
| `maxDepth?: number` | Unlimited | A non-negative safe integer. `0` yields nothing, `1` visits immediate children. Invalid values raise `RangeError`. |
| `exclude?: readonly string[]` | Include all | Match paths relative to the starting directory. Skip matches and descendants before following links or calling `filter`. |
| `filter?: (entry: WalkEntry) => boolean` | Include all | Return `false` synchronously to omit the entry and skip its entire subtree. |
| `symlinks?: SymlinkPolicy` | `'preserve'` | Controls which links appear and whether to descend through them. |
| `signal?: AbortSignal` | Omitted | Stop traversal when aborted. |

Each `WalkEntry` describes a single path at the time it was visited.
The filter receives the same entry the iterator would yield, after applying
the link policy. It never sees the starting directory. To select files while
still descending into directories, test `entry.type` inside the loop.

| Member | Type | Meaning |
| --- | --- | --- |
| `name` | `string` | Last component of the path. |
| `path` | `string` | Path relative to the context's `pwd`. Pass it directly to `read` or `write`. |
| `absolutePath` | `string` | Absolute path through the traversed tree, including any link names. |
| `type` | `EntryType` | One of `'file'`, `'directory'`, `'symlink'` or `'other'`, according to the link policy. |
| `depth` | `number` | Distance from the starting directory. Its children have depth 1. |
| `isFile()` | `boolean` | The entry is a regular file. |
| `isDirectory()` | `boolean` | The entry is a directory. |
| `isSymbolicLink()` | `boolean` | The entry is a link reported under `'preserve'`. |

For `src/lib/main.ts`, `fs.walk('src')` yields `src/lib/main.ts` and
`fs.at('src').walk()` yields `lib/main.ts`. Both report depth `2` and the
same `absolutePath`. Paths use the platform's separators. An entry outside
`pwd` can contain `..` or an absolute path on a different Windows drive.

```ts
import { createFs } from 'pwd-fs';

async function listSources() {
  const fs = createFs();
  await fs.write('src/lib/main.ts', 'export const value = 42;', { parents: true });
  for await (const entry of fs.walk('src')) {
    if (entry.type === 'file') console.log(entry.path); // src/lib/main.ts
  }

  const src = fs.sync.at('src');
  for (const entry of src.walk('.', { filter: entry => entry.name !== 'node_modules' })) {
    if (entry.type === 'file') console.log(entry.path); // lib/main.ts
  }
}

listSources().catch(console.error);
```

#### `glob`

`glob(pattern: string | readonly string[], options?: GlobOptions)`
→ `AsyncIterableIterator<string>` or `string[]` with `sync`

Searches from `pwd` using [Node.js glob patterns](https://nodejs.org/docs/latest-v24.x/api/fs.html#fspromisesglobpattern-options).
Pass one pattern or an array of alternatives. The results are paths relative
to `pwd` with native separators, ready to pass to `read` or another context
method. An unmatched pattern produces no results. Order is unspecified.

| `GlobOptions` | Default | Meaning |
| --- | --- | --- |
| `type?: EntryType` | All types | Select `'file'`, `'directory'`, `'symlink'` or `'other'`. A directory named `lib.ts` can also match `'**/*.ts'`. |
| `exclude?: readonly string[]` | Include all | Exclude patterns relative to `pwd`. |
| `signal?: AbortSignal` | Omitted | Check cancellation before starting and between asynchronous matches. |

```ts
import { createTempFs } from 'pwd-fs';

async function listModules() {
  await using project = await createTempFs();
  const src = project.at('src');
  await src.write('lib/main.ts', 'export const value = 42;', { parents: true });
  await src.write('lib/main.test.ts', 'test');

  const modules = src.glob(['**/*.ts', '**/*.tsx'], {
    type: 'file',
    exclude: ['**/*.test.ts']
  });
  console.log(await Array.fromAsync(modules)); // ['lib/main.ts'] on POSIX
  console.log(src.sync.glob('*', { type: 'directory' })); // ['lib']
}

listModules().catch(console.error);
```

By default `glob` uses the installed Node.js version's handling of dotfiles and
directory links. In [restricted contexts](#restricted-contexts), a literal
prefix such as `src/` in `src/**/*.ts` can follow links within `root`.
The remaining pattern uses `path.matchesGlob` on a checked walk. Wildcards
can match a link itself and never descend through it. Exclusions apply to
paths relative to `pwd`. For example, `exclude: ['build']` skips a child
named `build` even when the working directory is also named `build`.
Use [`walk`](#walk) for explicit link policies, depth
limits or entry metadata. Cancellation cannot interrupt a native glob
operation already in progress.

#### `watch`

`watch(path?: string, options?: WatchOptions)` → `AsyncIterableIterator<WatchEvent>`

Observes a file or directory, defaulting to `pwd`. The first `next()`
opens a watcher on the selected volume. Breaking out of the loop or calling `return()`
closes it and completes pending reads. The synchronous interface has
no watcher.

- `recursive?: boolean` includes nested directories where supported.
  The default is `false`.
- `maxQueue?: number` limits pending notifications to a positive safe
  integer, defaulting to `2048`.
- `signal?: AbortSignal` closes the watcher and rejects a pending or
  subsequent read with the cancellation reason.

A `'change'` event has a `path` relative to `pwd`. The entry may have
appeared, changed or disappeared. Node.js can supply a single name for
a rename, so the library does not infer a pair of paths. A `'rescan'`
event points to the watched path. Its `reason` is `'unknown'` when a
name is missing or ambiguous. For example, the watched directory and
a child can share the same name. The reason is `'overflow'` when the
bounded queue discards notifications.

```text
    Native notification
             |
      +------+------+
      |             |
  Known name   Unknown or overflow
      |             |
   change         rescan
      |             |
      v             v
  Check path   snapshot() + diff()
```

```ts
import { createTempFs } from 'pwd-fs';

async function observe() {
  await using files = await createTempFs();
  const events = files.watch('.', { signal: AbortSignal.timeout(5000) });
  try {
    const next = events.next();
    await files.write('status.txt', 'ready');
    const event = await next;
    if (!event.done) console.log(event.value.type, event.value.path);
  } finally {
    await events.return?.();
  }
}

observe().catch(console.error);
```

Notifications can be coalesced or lost by the OS without an explicit
warning. Reconcile periodically when completeness matters. Reopen a
file watcher after replacing the watched file, or watch the containing
directory. See [Node.js watch caveats](https://nodejs.org/docs/latest-v24.x/api/fs.html#caveats).
Use [`watchChanges()`](#watchchanges) to compare directory contents automatically.

#### `watchChanges`

`watchChanges(path?: string, options?: WatchChangesOptions)` → `ChangeWatcher`

Yields nonempty batches of `readonly SnapshotChange[]` for a directory,
defaulting to `pwd`. A batch describes the differences between two scans.
Each entry has a `path` relative to `pwd` and a `type` of `'added'`,
`'removed'`, `'modified'` or `'typeChanged'`. Paths use native separators
and sort in code unit order. A rename appears as removal and addition.

The first `next()` starts observation and takes the initial snapshot.
Existing entries form the baseline. If your own code will make the first
change, call `await watcher.ready()` first. It starts the same subscription
and waits for the baseline without consuming a batch.

```ts
import { createTempFs } from 'pwd-fs';

async function observeChanges() {
  await using files = await createTempFs();
  await files.mkdir('src');
  const watcher = files.watchChanges('src', {
    recursive: true,
    exclude: ['**/node_modules'],
    debounce: 100,
    rescanInterval: 1000,
    signal: AbortSignal.timeout(5000)
  });

  try {
    await watcher.ready();
    await files.write('src/main.ts', 'export {}');
    for await (const changes of watcher) {
      for (const change of changes) console.log(change.type, change.path);
      break;
    }
  } finally {
    await watcher.return();
  }
}

observeChanges().catch(console.error);
```

```text
     watch() notifications           Periodic check
              |                         (optional)
              v                             |
      Wait for quiet                        |
              |                             |
              +-------------+---------------+
                            |
                            v
   Previous snapshot    Current snapshot
           |                    |
           +---------+----------+
                     |
                     v
                   diff()
                     |
                     v
              Nonempty batch
```

| `WatchChangesOptions` | Default | Meaning |
| --- | --- | --- |
| `recursive?: boolean` | `false` | Scan immediate children. Enable to include descendants. |
| `debounce?: number` | `100` | Wait for this many milliseconds of quiet after a notification. Zero schedules an immediate scan. |
| `rescanInterval?: number` | `0` | Periodically check for missed notifications. Zero disables polling. |
| `exclude?: readonly string[]` | Include all | Skip matching entries and subtrees. Patterns are relative to the selected directory. |
| `hash?: boolean` | `false` | Compare SHA-256 digests instead of modification times for equal-sized files. Reads every selected file on every scan. |
| `concurrency?: number` | `8` | Limit active scan branches to a positive safe integer. |
| `maxQueue?: number` | `2048` | Bound the underlying [`watch()`](#watch) queue. An overflow requests a fresh scan. |
| `signal?: AbortSignal` | Omitted | Close the subscription and reject pending reads with the cancellation reason. |

Both delays accept integers from 0 through 2147483647 milliseconds.
The periodic check can trigger a scan during a continuous burst. While
the consumer processes a batch, the watcher remembers the need to scan
again. A new scan waits for the next read. Breaking out of the loop or
calling `return()` closes the watcher and completes pending reads.

A file created and deleted between scans can go unseen. A scan can
also observe a tree mid-update. The [snapshot rules](#snapshot) apply
to symbolic links. For raw notifications about a single file, use
[`watch()`](#watch).

#### `checkPortability`

`checkPortability(path?: string, options?: ScanOptions)`
→ `Promise<readonly PortabilityIssue[]>` or `readonly PortabilityIssue[]` with `sync`

Checks descendant names relative to the selected directory, defaulting
to `pwd`. It leaves the tree unchanged and skips excluded subtrees.
Each finding has a `path` and a `type`.

| Issue | Example |
| --- | --- |
| `case-collision` | `Logo.svg` and `logo.svg` in one directory. `conflictsWith` gives the first spelling. |
| `reserved-name` | Windows device names such as `NUL.txt` or `COM1`. |
| `invalid-character` | A Windows-reserved character or an ASCII control character. |
| `trailing-dot` or `trailing-space` | A name ending in a period or a space. |

```ts
import { createFs } from 'pwd-fs';

async function checkOutput() {
  const files = createFs();
  const issues = await files.checkPortability('.', { exclude: ['.git', 'node_modules'] });
  for (const issue of issues) console.log(issue.type, issue.path);
}

checkOutput().catch(console.error);
```

Case comparisons use JavaScript lowercase conversion. A clean report
covers these checks only. Exact case folding, Unicode normalization and
path length limits depend on the destination filesystem.

#### Exclusion Patterns

Use forward slashes in patterns on all platforms. `walk`, `copyTo` and
`copyInto` test each path with `path.matchesGlob`. Matching a directory
skips its entire subtree. For example, `'**/node_modules'` excludes the
directory itself, while `'**/node_modules/**'` matches paths inside it.

| Operation | Base for `exclude` | Example that skips `src/lib/cache` |
| --- | --- | --- |
| `fs.glob('src/**/*.ts', options)` | `fs.pwd` | `'src/lib/cache'` |
| `fs.snapshot('src', options)` and other scans | Selected directory | `'lib/cache'` |
| `fs.walk('src', options)` | Starting directory | `'lib/cache'` |
| `fs.copyTo('src', 'dist', options)` | Source directory | `'lib/cache'` |
| `fs.copyInto('src', 'out', options)` | Source directory | `'lib/cache'` |

These bases affect matching only. `walk('src')` still yields `entry.path`
relative to `pwd`. Copy filters still receive absolute paths.

#### Symbolic Link Policies

`SymlinkPolicy` controls links encountered by `copyInto`, `copyTo` and `walk`.

| Policy | Copy | Walk |
| --- | --- | --- |
| `'preserve'` (default) | Recreates the link with its stored target text. A relative target can resolve differently at the new location. | Reports a link without descending into it. |
| `'skip'` | Omits the link. A link at the source root skips the whole copy. | Omits the link and its descendants. |
| `'follow'` | Copies the target under the link's name. | Reports the target's type and descends into linked directories. |

A walk must start at a directory. A file or a preserved link at the starting
path raises `ENOTDIR`. With `'skip'` a starting link yields nothing.
Use `'follow'` to start from a link to a directory.

Following a link can take an operation outside `pwd`. A [restricted context](#restricted-contexts)
rejects a link that leads outside `root` when followed. A cycle in the current
chain of directories raises `ELOOP`. Independent links to the same directory
can each be visited. Following a dangling link normally raises `ENOENT`.

#### Concurrency and Cancellation

`emptyDir` accepts `TraversalOptions` directly. `RemoveOptions`, `CopyOptions`,
`CopyToOptions`, `MoveOptions`, `ScanOptions`, `PermissionOptions` and
`ChownOptions` inherit those settings.

- `concurrency?: number` limits the number of active branches across the
  entire asynchronous operation. It defaults to `8` and must be a positive
  safe integer. Invalid values raise `RangeError`. Set it to `1` for serial
  traversal. The synchronous interface always runs serially.
- `signal?: AbortSignal` requests cancellation. Traversal checks the signal
  between operations. On failure, the asynchronous traversal stops scheduling
  branches and waits for active branches to settle before rejecting. Changes
  already made can remain on disk.

`createReadStream`, `createWriteStream`, `readLines`, `tail`, `tailJsonLines`,
`findUp`, `walk`, `watch` and `glob` accept `signal` without a concurrency setting.
[`watchChanges`](#watchchanges) applies `concurrency` to each directory scan.
`read`, `readIfExists`, `readBuffer`, `openBlob`, `hash`, `equals`, `write`,
`writeJson`, `update`, `updateJson` and `withLock` also accept a signal.
A synchronous call can check a signal that has already been aborted, but
cannot process a timer while it blocks the event loop.

### Error Handling

Handle failures at the operation that can fail. Filesystem errors can
carry `code`, `path`, `dest` and `syscall`. Use the code to distinguish
expected cases. For an iterator, surround the loop with `try` and `catch`.

| Error | Typical cause |
| --- | --- |
| `ENOENT` | A path component or a followed link target is missing. |
| `EISDIR` | A file operation such as `openBlob` received a directory. |
| `EEXIST` | A copy destination exists, a link name is taken, or exclusive creation failed. |
| `ENOTDIR` | A directory was required, for example at the root of `emptyDir`. |
| `ENOTEMPTY` | A directory still has children and removal was requested without `recursive: true`. |
| `EACCES` or `EPERM` | The process lacks permission for the operation. |
| `ELOOP` | Following a link creates a cycle. |
| `EXDEV` | A native rename crossed filesystems or a destination context belongs to another storage volume. |
| `ENOTSUP` | A memory context received `open()` or `durable: true`, a batch encountered an intermediate link or an operation encountered an unsupported entry type. |
| `ERR_FS_PATH_OVERLAP` | The source and destination overlap during copy, move or synchronization. The error includes `path` and `dest`. |
| `ERR_FS_OUTSIDE_ROOT` | A path or a followed link left the [restricted root](#restricted-contexts). The error includes `path` and `root`. |
| `ERR_FS_PROTECTED_PATH` | Removal or replacement would delete a protected directory. The error includes `path`. |
| `ERR_FS_ATOMIC_TARGET` | The atomic replacement target exists and is not a regular file. The error includes `path`. |
| `ERR_FS_WRITE_FINALIZATION` | A [write finalization error](#writefinalizationerror) whose cause has no system code. |
| `ERR_FS_MOVE_CHANGED` | The source changed before a cross-device move could publish its copy. |
| `ERR_FS_MOVE_INCOMPLETE` | The destination was published and source cleanup failed. |
| `ERR_FS_SYNC_CONFLICT` | Changing the entry type requires pruning or would delete an excluded path. |
| `ERR_FS_STALE_PLAN` | The preview was already used or no longer describes the trees. |
| `ERR_FS_DEDUPLICATION_INCOMPLETE` | Deduplication stopped after one or more replacements. See `applied` and `cause`. |
| `ERR_FS_SYNC_INCOMPLETE` | Synchronization stopped after some entries were applied. |
| `ERR_FS_BATCH_INCOMPLETE` | A batch stopped after completing one or more steps. See `applied`, `failed` and `cause`. |
| `ERR_FS_UPDATE_BUSY` | A synchronous or nested update would have to wait for an active update. The error includes `path`. |
| `ERR_FS_LOCK_BUSY` | A single attempt found the lock occupied, or a callback tried to acquire a lock it already holds. |
| `ERR_FS_LOCK_TIMEOUT` | The wait for a lock expired before the callback started. |
| `ERR_FS_LOCK_LOST` | The lock or owner marker was missing or replaced at release. The callback may have already changed files. |

Lock errors include the absolute resource `path` and the directory
`lockPath`. Other filesystem errors keep their native codes. If both the
callback and release fail, `SuppressedError.suppressed` holds the callback
failure and `SuppressedError.error` holds the release failure.

This example treats only a missing configuration as optional. Invalid JSON
and permission errors still reach the caller.

```ts
import { createFs } from 'pwd-fs';

async function readOptionalConfig(): Promise<unknown> {
  const value = await createFs().readJsonIfExists('optional.json');
  return value === undefined ? {} : value;
}

readOptionalConfig().then(console.log).catch(console.error);
```

#### `WriteFinalizationError`

Check `error instanceof WriteFinalizationError` when deciding whether a
failed call can be retried. The error carries the absolute destination
`path`, the original `cause`, its system `code` when available and the
failed `phase`.

| `phase` | What failed | `published` |
| --- | --- | --- |
| `file-sync` | Flushing the file during a durable write | `false` for atomic writes, `true` for direct writes |
| `close` | Closing the file after a successful flush | `false` for atomic writes, `true` for direct writes |
| `cleanup` | Removing a temporary name | `true` after exclusive creation, `false` after matching the destination |
| `directory-sync` | Resolving, opening, syncing or closing a containing directory | `true` |

If cleanup and directory sync both fail after linking, the directory error
includes the earlier `cleanupError`. A failure during writing or publication
still takes precedence over cleanup. Other errors from direct writes can
leave partial data even when the error has no `published` field.

## License

Licensed under the [MIT License](LICENSE).
