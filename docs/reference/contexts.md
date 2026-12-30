# Contexts and Paths

[API reference](./index.md) · [Examples](https://woodger.org/pwd-fs/examples)

## `createFs`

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

## Restricted Contexts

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
  both endpoints of a transfer and paths in [batches](./sync.md#batch) and [sync plans](./sync.md#planchanges).
- `resolve()` and `at()` check paths immediately without touching storage.
  I/O checks links as it follows them. You can inspect a link with `lstat()`
  or `readlink()` and remove it even when reading its target would fail.
  Stream factories check the path before returning a stream.
- [`findUp()`](./search.md#findup) stops at `root`. [`glob()`](./search.md#glob) checks the starting
  directory of each pattern and skips directory links during wildcard traversal.
- The parent of a missing root must already exist. Use `await project.mkdir()`
  before [durable writes](./write.md#durable-writes) on POSIX so the write can finish
  without opening a directory above `root`.

**Use trusted directories.** A restricted context cannot isolate untrusted
code. A path can change between a check and the operation. Hard-linked
files may also have names outside the project. See the
[path guarantees](../standards.md#directory-contexts-and-paths).

## `createMemoryFs`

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
usual [`parents` option](./write.md#write).

- By default, `pwd` starts at the platform root, such as `/` or `C:\`. The volume root is
  protected from removal and emptying. Use `project.at('work')` for a
  directory you can empty.
- `createMemoryFs({ 'src/main.ts': '' }, { root: 'project', restricted: true })`
  creates `project` on the private volume and resolves initial paths from
  there. The same [boundary](#restricted-contexts) applies during initialization.
- `at()`, `sync`, `tempDir()` and `tempFile()` use the same volume.
  Absolute paths and symbolic links also resolve inside that volume.
  A path string by itself carries no storage information.
- [`open()`](./read.md#open) requires an OS file handle and raises `ENOTSUP` in
  memory. Streams work on either storage. [`openBlob()`](./read.md#openblob)
  captures a snapshot of the bytes in memory.
- [Durable writes](./write.md#durable-writes) require persistent storage. Setting
  `durable: true` raises `ENOTSUP` before changing the volume.
- Use [`createTempFs()`](#createtempfs) to test host permissions, available
  disk space, native glob behavior or operating system notifications.
  See the [storage guarantees](../standards.md#storage-adapters).

## `createTempFs`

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

## `pwd`

`readonly pwd: string`

The absolute base directory of the context. Both interfaces implement
`FileSystemPaths`, which exposes `pwd`, `resolve` and the optional
[`root`](#root). Reading `pwd` does not check whether the directory still exists.

## `root`

`readonly root?: string`

The absolute path of the initial directory in a [restricted context](#restricted-contexts).
Contexts created with [`at()`](#at) share the same `root` even when their
`pwd` differs. Unrestricted contexts omit `root`.

## `at`

`at(path: string)` → `FileSystem` or `FileSystemSync` on the sync interface

Creates a new context with `resolve(path)` as its base. The original stays
unchanged. `fs.at('src').at('lib')` and `fs.at('src/lib')` use the same base.
Call [`mkdir()`](./directories.md#mkdir) on a new context to create its directory.

## `resolve`

`resolve(path: string)` → `string` on both interfaces

Resolves and normalizes a path without accessing the filesystem.
`resolve('.')` returns `pwd`. Absolute inputs and `..` can reach locations
outside `pwd`. Validate untrusted paths separately. To follow symbolic
links and check that a target exists, use [`realpath`](./links.md#realpath).

## `sync`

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

## `tempDir`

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
disposal. The usual [`remove('.')` protection](./directories.md#remove) still applies.

## `tempFile`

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
[streaming sources](./write.md#streaming-writes). Await each write before starting
the next one. With `using file = fs.sync.tempFile()`, pass a string or
`Uint8Array` to `file.write(data)`. Both forms continue at the current
file position and encode strings as UTF-8.

On block exit, including on errors, disposal closes the file and removes
its original path if it still refers to that file. The identity check and
removal are separate operations. Avoid concurrent changes to that path.
With a plain `const`, call `await file[Symbol.asyncDispose]()` or
`file[Symbol.dispose]()` explicitly. Later writes fail with `EBADF`.
