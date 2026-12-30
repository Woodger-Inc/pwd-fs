# Directories and Copies

[API reference](./index.md) · [Examples](https://woodger.org/pwd-fs/examples)

## `mkdir`

`mkdir(path?: string, options?: MkdirOptions)`
→ `Promise<void>` or `void` with `sync`

Creates the directory and any missing parents. The default path is `'.'`,
so `fs.at('build/output').mkdir()` creates the context directory itself.
An existing directory succeeds without changing its permissions. An existing
regular file at the requested path raises `EEXIST`.

The OS applies its normal creation permissions by default. On POSIX,
`MkdirOptions.umask` overrides the process mask for **every newly created directory**.
See [creation permissions](#creation-permissions).

## `readdir`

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

Use [`walk`](./search.md#walk) to visit descendants or inspect entry types.

## `opendir`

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

## `copyInto`

`copyInto(source: string, directory: Directory, options?: CopyOptions)`
→ `Promise<void>` or `void` with `sync`

Copies a file, directory tree or link into an existing directory. The
destination name is the source basename. `Directory` accepts a path string
or a `FileSystemPaths` object, including a `FileSystem` or `FileSystemSync`.
A string resolves against the source context. An object supplies its own `pwd`.

## `copyTo`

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

## Copy Options

Both methods share `CopyOptions` and recurse into directories by default. An extra
`recursive` field in a shared options object cannot disable traversal or
the checks before replacement.

| Option | Default | Meaning |
| --- | --- | --- |
| `overwrite?: boolean` | `false` | An existing destination normally raises `EEXIST`. Set to `true` to replace the entire target entry. |
| `atomic?: boolean` | `false` | [Publish one complete file](#atomic-and-durable-copies) by hard link or rename. |
| `durable?: boolean` | `false` | Request [storage synchronization](./write.md#durable-writes) for one regular file. |
| `exclude?: readonly string[]` | Include all | Skip matching source paths and their subtrees before calling `filter` or following links. |
| `filter?: (source: string, destination: string) => boolean` | Include all | Receives absolute paths including the final name. Return `false` to skip an entry and its descendants. |
| `symlinks?: SymlinkPolicy` | `'preserve'` | Copy links as links, follow their targets or skip them. See [link policies](./search.md#symbolic-link-policies). |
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
See [exclusion patterns](./search.md#exclusion-patterns).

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

## Atomic and Durable Copies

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
[`WriteFinalizationError.published`](./write.md#writefinalizationerror) before retrying.

## Creation Permissions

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

For [`write`](./write.md#write) and [`writeJson`](./json.md#writejson), specify the creation
`mode` directly. The process umask applies to those operations and to parent
directories created with `parents: true`, including by `copyTo`. The copy
`umask` option applies only to the copied tree.

## `rename`

`rename(source: string, destination: string)`
→ `Promise<void>` or `void` with `sync`

Moves or renames an entry using the exact destination path. The destination
parent must exist. The underlying filesystem determines whether an existing
destination can be replaced. A move across filesystems can fail with
`EXDEV`. Use [`move`](#move) to support moves across filesystems.

## `move`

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

## `remove`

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
disables it. A [restricted context](./contexts.md#restricted-contexts) also checks `root`.

## `emptyDir`

`emptyDir(path: string, options?: TraversalOptions)`
→ `Promise<void>` or `void` with `sync`

Deletes all children and keeps the directory. An empty directory succeeds.
`emptyDir('.')` clears the current context. Ancestors and filesystem roots
remain protected.
A missing path raises `ENOENT`. A file or a symbolic link at the starting
path raises `ENOTDIR`, even if the link points to a directory.

Both deletion methods accept [`TraversalOptions`](./search.md#concurrency-and-cancellation).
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
