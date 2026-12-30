# Links and Permissions

[API reference](./index.md) · [Examples](https://woodger.org/pwd-fs/examples)

## `link`

`link(existingPath: string, newPath: string)` → `Promise<void>` or `void` with `sync`

Creates a hard link on the same filesystem. The new name must be unused
and its parent must exist. Direct changes to the file are visible through
both names. [Atomic replacement](./write.md#atomic-writes) changes only the selected name.

## `symlink`

`symlink(target: string, path: string)`
→ `Promise<void>` or `void` with `sync`

Creates a link at the **second** path. Both arguments resolve against
`pwd`, so a relative target is stored as an absolute path. The link's
parent directory must exist. An existing entry at `path` raises `EEXIST`.

On POSIX the target may be missing. On Windows the library checks the
target first to choose a junction for a directory or a file link for a file.

## `readlink`

`readlink(path: string, options?: { encoding?: BufferEncoding })`
→ `Promise<string>` or `string` with `sync`

Reads the target text stored in a symbolic link. The default encoding is
`'utf8'`. An existing link created by another tool may store a relative
target. Reading that text still works if the target has disappeared.

## `realpath`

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

## `utimes`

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

## `lutimes`

`lutimes(path: string, atime: TimeLike, mtime: TimeLike)`
→ `Promise<void>` or `void` with `sync`

Accepts the same timestamps as [`utimes`](#utimes). Sets them on the final
entry itself, leaving a symbolic link's target untouched. Filesystem errors
propagate when link timestamps cannot be changed.

## `chmod`

`chmod(path: string, mode: number, options?: PermissionOptions)`
→ `Promise<void>` or `void` with `sync`

Sets the numeric mode. For example, `await fs.chmod('build.sh', 0o750)`
makes a script executable by its owner and group on POSIX. With
`recursive: true`, every selected file and directory receives the
**same mode**. Children are processed before their parents. Choose a mode
that allows directory traversal where needed.

## `chown`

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

## Permission Options

| Option | Applies to | Default | Meaning |
| --- | --- | --- | --- |
| `recursive?: boolean` | Both | `false` | Also process descendants of a directory. |
| `symlinks?: 'skip'` or `'follow'` | Both | `'skip'` for recursive changes, `'follow'` otherwise | Skip the link or apply changes to its target. |
| `concurrency?: number` | Both | `8` | Maximum number of active asynchronous branches. |
| `signal?: AbortSignal` | Both | Omitted | Request cancellation. |
| `uid?: number` | `chown` | Current owner | Set the user ID. |
| `gid?: number` | `chown` | Current group | Set the group ID. |

`PermissionOptions` extends [`TraversalOptions`](./search.md#concurrency-and-cancellation).
`ChownOptions` adds `uid` and `gid`. Neither method accepts `'preserve'`
for `symlinks`.

## `lchown`

`lchown(path: string, options?: Pick<ChownOptions, 'uid' | 'gid'>)`
→ `Promise<void>` or `void` with `sync`

Changes ownership of one entry, including a dangling symbolic link.
Omitted IDs keep their current values. Windows only checks that the
entry exists.

## `bitmask`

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
