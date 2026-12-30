# API Reference

The package exports [`createFs`](./contexts.md#createfs), [`createMemoryFs`](./contexts.md#creatememoryfs),
[`createTempFs`](./contexts.md#createtempfs), [`bitmask`](./links.md#bitmask) and
[`WriteFinalizationError`](./write.md#writefinalizationerror) at runtime.
Import interfaces and option types with `import type`. See the TypeScript
declarations for [`FileSystem`](../../src/types/file-system.ts),
[`FileSystemSync`](../../src/types/file-system-sync.ts) and
[public types](../../src/types.ts).

## Topics

- [Contexts and paths](./contexts.md) · [Directories and copies](./directories.md) · [Search and traversal](./search.md)
- [Metadata and comparison](./metadata.md) · [Links and permissions](./links.md)
- [Reading and streams](./read.md) · [Writing and updating](./write.md) · [JSON and JSON Lines](./json.md)
- [Snapshots and synchronization](./sync.md) · [Watching for changes](./watch.md)

## Find a Method

| Task | API |
| --- | --- |
| Set the working directory | [`createFs`](./contexts.md#createfs), [`pwd`](./contexts.md#pwd), [`root`](./contexts.md#root), [`at`](./contexts.md#at), [`resolve`](./contexts.md#resolve), [`sync`](./contexts.md#sync) |
| Keep operations inside a project | [Restricted contexts](./contexts.md#restricted-contexts) |
| Create an isolated filesystem in memory | [`createMemoryFs`](./contexts.md#creatememoryfs) |
| Create temporary directories and files | [`createTempFs`](./contexts.md#createtempfs), [`tempDir`](./contexts.md#tempdir), [`tempFile`](./contexts.md#tempfile) |
| Work with a native file handle | [`open`](./read.md#open) |
| Read and write files | [`read`](./read.md#read), [`readLines`](./read.md#readlines), [`readIfExists`](./read.md#readifexists), [`readBuffer`](./read.md#readbuffer), [`readBufferIfExists`](./read.md#readbufferifexists), [`readRange`](./read.md#readrange), [`openBlob`](./read.md#openblob), [`write`](./write.md#write), [`append`](./write.md#append), [`touch`](./write.md#touch), [`update`](./write.md#update) |
| Coordinate writers across processes | [`withLock`](./write.md#withlock), [update ordering](./write.md#update-ordering) |
| Stream files | [`createReadStream`](./read.md#createreadstream), [`createWriteStream`](./read.md#createwritestream), [streaming writes](./write.md#streaming-writes), [stream pipelines](./read.md#stream-pipelines) |
| Hash and compare files | [`hash`](./metadata.md#hash), [`equals`](./metadata.md#equals), [`sameFile`](./metadata.md#samefile) |
| Measure a directory and manage duplicate files | [`directorySize`](./metadata.md#directorysize), [`findDuplicates`](./metadata.md#findduplicates), [`planDeduplication`](./metadata.md#plandeduplication) |
| Parse and serialize JSON | [`readJson`](./json.md#readjson), [`readJsonIfExists`](./json.md#readjsonifexists), [`writeJson`](./json.md#writejson), [`updateJson`](./json.md#updatejson) |
| Process JSON Lines | [`readJsonLines`](./json.md#readjsonlines), [`writeJsonLines`](./json.md#writejsonlines), [`appendJsonLines`](./json.md#appendjsonlines) |
| Read recent lines and follow growing files | [`tail`](./read.md#tail), [`tailJsonLines`](./json.md#tailjsonlines) |
| Work with directories | [`findUp`](./search.md#findup), [`mkdir`](./directories.md#mkdir), [`readdir`](./directories.md#readdir), [`opendir`](./directories.md#opendir), [`walk`](./search.md#walk), [`glob`](./search.md#glob) |
| Copy or move entries | [`copyInto`](./directories.md#copyinto), [`copyTo`](./directories.md#copyto), [`rename`](./directories.md#rename), [`move`](./directories.md#move) |
| Compare or verify trees | [`snapshot`](./sync.md#snapshot), [`diff`](./sync.md#diff), [`manifest`](./sync.md#manifest), [`verify`](./sync.md#verify) |
| Synchronize directories | [`planChanges`](./sync.md#planchanges), [`syncTo`](./sync.md#syncto) |
| Preview and apply related operations | [`batch`](./sync.md#batch) |
| Monitor changes and check filenames | [`watch`](./watch.md#watch), [`watchChanges`](./watch.md#watchchanges), [`checkPortability`](./search.md#checkportability) |
| Manage file length, timestamps, hard links and capacity | [`truncate`](./write.md#truncate), [`utimes`](./links.md#utimes), [`lutimes`](./links.md#lutimes), [`link`](./links.md#link), [`statfs`](./metadata.md#statfs) |
| Delete entries | [`remove`](./directories.md#remove), [`emptyDir`](./directories.md#emptydir) |
| Check access and metadata | [`exists`](./metadata.md#exists), [`access`](./metadata.md#access), [`stat`](./metadata.md#stat), [`statIfExists`](./metadata.md#statifexists), [`size`](./metadata.md#size), [`lstat`](./metadata.md#lstat), [`lstatIfExists`](./metadata.md#lstatifexists) |
| Identify a file or directory | [`isFile`](./metadata.md#isfile), [`isDirectory`](./metadata.md#isdirectory), [`isSymlink`](./metadata.md#issymlink) |
| Work with symbolic links | [`symlink`](./links.md#symlink), [`readlink`](./links.md#readlink), [`realpath`](./links.md#realpath) |
| Manage permissions | [`chmod`](./links.md#chmod), [`chown`](./links.md#chown), [`lchown`](./links.md#lchown), [`bitmask`](./links.md#bitmask) |

See also [calling conventions](#calling-conventions), [copy options](./directories.md#copy-options),
[link policies](./search.md#symbolic-link-policies),
[concurrency and cancellation](./search.md#concurrency-and-cancellation) and
[error handling](#error-handling).

## Calling Conventions

- `fs` denotes a `FileSystem` returned by a factory. Use `await` for a
  promise and `for await...of` for an async iterator. [`createReadStream`](./read.md#createreadstream)
  and [`createWriteStream`](./read.md#createwritestream) return Node.js streams immediately.
- `fs.sync` is a `FileSystemSync`. It returns values directly and throws
  on failure. Synchronous I/O blocks the event loop. Only the async
  interface supports [`open`](./read.md#open), `createReadStream`, `createWriteStream`,
  [`watch`](./watch.md#watch), [`watchChanges`](./watch.md#watchchanges), [`tail`](./read.md#tail), [`tailJsonLines`](./json.md#tailjsonlines),
  [`openBlob`](./read.md#openblob) and [streaming writes](./write.md#streaming-writes).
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

## Error Handling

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
| `ERR_FS_OUTSIDE_ROOT` | A path or a followed link left the [restricted root](./contexts.md#restricted-contexts). The error includes `path` and `root`. |
| `ERR_FS_PROTECTED_PATH` | Removal or replacement would delete a protected directory. The error includes `path`. |
| `ERR_FS_ATOMIC_TARGET` | The atomic replacement target exists and is not a regular file. The error includes `path`. |
| `ERR_FS_WRITE_FINALIZATION` | A [write finalization error](./write.md#writefinalizationerror) whose cause has no system code. |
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
