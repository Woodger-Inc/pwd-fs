# Metadata and Comparison

[API reference](./index.md) · [Examples](https://woodger.org/pwd-fs/examples)

## `exists`

`exists(path: string)` → `Promise<boolean>` or `boolean` with `sync`

Checks whether a path resolves to an existing target. Returns `false`
only for `ENOENT`, including a dangling symbolic link. Access errors,
invalid arguments and other failures propagate. To inspect the link
itself, use [`lstat`](#lstat).

## `access`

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

## `stat`

`stat(path: string)` → `Promise<Stats>` or `Stats` with `sync`

Returns the target's `Stats` from `node:fs`. Follows symbolic links.
A dangling link raises `ENOENT`. Use `stats.isFile()` and
`stats.isDirectory()` to identify the target, `stats.size` for its size
in bytes and [`bitmask(stats.mode)`](./links.md#bitmask) for its permission bits.

## `statIfExists`

`statIfExists(path: string)` → `Promise<Stats | undefined>` or `Stats | undefined` with `sync`

Follows links like [`stat`](#stat). Returns `undefined` only for `ENOENT`,
including a missing link target. Other filesystem errors propagate.

## `lstat`

`lstat(path: string)` → `Promise<Stats>` or `Stats` with `sync`

Inspects the final directory entry itself. For a symbolic link,
`stats.isSymbolicLink()` is `true` even if the link's target is missing.
A missing entry still raises `ENOENT`.

## `lstatIfExists`

`lstatIfExists(path: string)` → `Promise<Stats | undefined>` or `Stats | undefined` with `sync`

Returns the same metadata as [`lstat`](#lstat), including for a dangling
link. Only a missing entry (`ENOENT`) returns `undefined`.

## `isFile`

`isFile(path: string)` → `Promise<boolean>` or `boolean` with `sync`

Returns `true` for a regular file or a link to one. A missing target or
another file type returns `false`. Other filesystem errors propagate.

## `isDirectory`

`isDirectory(path: string)` → `Promise<boolean>` or `boolean` with `sync`

Returns `true` for a directory or a link to one. A missing target or
another file type returns `false`. Other filesystem errors propagate.

## `isSymlink`

`isSymlink(path: string)` → `Promise<boolean>` or `boolean` with `sync`

Returns `true` for a symbolic link even when its target is missing.
A missing entry or another file type returns `false`.

## `size`

`size(path: string)` → `Promise<number>` or `number` with `sync`

Returns [`stat(path)`](#stat)'s size in bytes. Follows symbolic links.
A missing target raises `ENOENT`. Directory sizes depend on the filesystem.
Use [`directorySize`](#directorysize) to sum the files inside a directory.

## `statfs`

`statfs(path?: string)` → `Promise<StatsFs>` or `StatsFs` with `sync`

On disk, returns native filesystem statistics for the selected path, defaulting
to `pwd`. Multiply `bavail` by `bsize` to estimate available bytes for
the caller. The result describes the filesystem containing the path.
Memory volumes report simulated capacity.

## `directorySize`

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
[`signal` and `concurrency`](./search.md#concurrency-and-cancellation) and raise
`RangeError` if a returned byte count would exceed `Number.MAX_SAFE_INTEGER`.

## `hash`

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

## `equals`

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

## `sameFile`

`sameFile(left: string, right: string)` → `Promise<boolean>` or `boolean` with `sync`

Follows symbolic links and compares device and inode numbers using bigint
statistics. Hard links to one file return `true`. Separate copies with
identical bytes return `false`. Use [`equals`](#equals) to compare contents.
A missing target on either side returns `false`. Other errors propagate.

## `findDuplicates`

`findDuplicates(path?: string, options?: FindDuplicatesOptions)`
→ `Promise<readonly DuplicateGroup[]>` or `readonly DuplicateGroup[]` with `sync`

Returns one group per set of two or more distinct files with identical
bytes. Each `DuplicateGroup` contains the `size` of one file in bytes and
the `paths` of all copies. As with [`walk`](./search.md#walk), paths are relative to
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

## `planDeduplication`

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
[platform guarantees](../standards.md#hard-link-deduplication).
