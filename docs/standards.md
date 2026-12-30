# Standards and Platform Guarantees

`pwd-fs` targets Node.js 24.8.0 and later. The
[API reference](./reference/index.md) defines the public interface.
This guide explains which conventions come from Node.js, which depend on
the host filesystem and where the library makes its own choices.

## Storage Adapters

`createFs()` and `createTempFs()` use the host filesystem.
[`createMemoryFs()`](./reference/contexts.md#creatememoryfs) creates one private
`memfs` volume per call. Both adapters use the same directory contexts,
path checks, link policies, traversal and replacement logic. Derived
contexts and temporary entries stay on their original volume. Passing
a destination context from another adapter instance to `copyInto`,
`planChanges` or `syncTo` raises `EXDEV` before either tree changes.
Strings always name paths on the calling context's volume.

The native platform guarantees below apply to disk contexts. For tests
in memory, account for these differences.

| Feature | Memory volume |
| --- | --- |
| Paths and links | Paths use host separators. A volume has a single root. Absolute paths and link targets stay in memory. |
| Permissions and capacity | Mode bits, ownership and `statfs` describe the virtual volume. Host ACLs, the process umask and free disk space do not determine these values. |
| Streams and handles | Node.js streams use virtual descriptors. `open()` rejects with `ENOTSUP` because it promises an OS-backed `FileHandle`. |
| Durable writes | `durable: true` raises `ENOTSUP` before creating directories, consuming records or running update callbacks. |
| Blobs | Opening captures a snapshot. Later writes leave those bytes unchanged. |
| Glob and watch | `memfs` handles unrestricted glob queries and notifications. Test platform-specific patterns, event delivery and permissions on disk. |

## Directory Contexts and Paths

[ECMA-419, section 27](https://ecma-international.org/wp-content/uploads/ECMA-419_4th_edition_june_2026.pdf#page=102)
describes a `Directory` object for embedded JavaScript. `createFs` and `at`
share the idea of resolving paths relative to a directory. A `pwd-fs`
context stores an absolute path. It can refer to a directory that does
not exist yet, and later calls to `process.chdir()` leave `pwd` unchanged.

- A string is a native path. For a `file:` URL object, `createFs` uses
  [Node.js `fileURLToPath`](https://nodejs.org/download/release/v24.22.3/docs/api/url.html#urlfileurltopathurl-options)
  to convert the URL to a platform path. [RFC 8089](https://www.rfc-editor.org/rfc/rfc8089)
  describes the URI scheme.
- `resolve` performs lexical resolution. `realpath` follows links on the selected volume.
  Lookups inherit the filesystem's case sensitivity. `walk` and `glob`
  return paths relative to `pwd` with native separators.
- Absolute paths, `..` and symbolic links can reach outside `pwd`. By
  default there is no path boundary. The checks protecting `pwd`, its
  ancestors and filesystem roots from [removal](./reference/directories.md#remove)
  apply in both modes. `emptyDir('.')` can still delete all children
  of the working directory.

### Restricted Contexts

With [`restricted: true`](./reference/contexts.md#restricted-contexts) the factory's
initial `pwd` becomes the immutable `root`. Derived contexts share this
boundary. Both interfaces compare normalized paths using native path
components. The calling context checks both endpoints even when another
context supplies the destination. A violation raises `ERR_FS_OUTSIDE_ROOT`
with `root` and `path`. Optional reads and forced removal propagate that error.

The root can be absent if its parent exists. A recursive `mkdir` may create
the root and descendants. A POSIX durable write needs an existing root
because synchronizing a new root would require opening its parent.

`resolve` and `at` perform lexical checks. Before an operation follows a
link, the adapter checks its target component by component, including links
to missing files. The root itself must not be a link when accessed as a
directory. Ancestors above the root are trusted. Inspecting, unlinking or
renaming a final link operates on the entry. A preserved link can retain
external target text. Following that link is still subject to the boundary.

`findUp` includes the root and stops there. Restricted `glob` checks each
literal search prefix and traverses descendants without following directory
links. Starting a recursive watcher checks the tree synchronously because
native registration can follow links. The check uses directory entry types
to skip regular files and validates each link before reusing a directory
already scanned during this registration. Each new subscription checks the
tree again. The host controls later notifications.

**This mode prevents accidental path escapes.** It cannot isolate untrusted
code. Checks and system calls are separate. Other writers can replace a
path between them. Mounts and hard links can expose the same data under
different names. Open handles continue to refer to their original files.

## Creation and Copying

The POSIX reference is the Base Specifications, Issue 8
([IEEE Std 1003.1-2024](https://standards.ieee.org/ieee/1003.1/7700/),
[ISO/IEC/IEEE 9945:2026](https://www.iso.org/standard/91911.html)).
The following rules cover the nine owner, group and other permission bits
on POSIX systems. They apply to both asynchronous and synchronous calls.

| Operation | Default request for a new entry | Explicit option |
| --- | --- | --- |
| [`mkdir`](./reference/directories.md#mkdir) | `0o777` for each missing directory | `umask` sets the final bits to `0o777 & ~umask`. Existing directories keep their modes. |
| [`write`](./reference/write.md#write), `writeJson`, `append`, `touch` and [JSON Lines writers](./reference/json.md#json-lines) | `0o666` | `mode` changes the creation request. It leaves the permissions of an existing regular file intact. |
| [`copyTo`](./reference/directories.md#copyto) and `copyInto` | Each regular file or directory's own `source.mode & 0o777` | `umask` sets the final bits to `source.mode & 0o777 & ~umask`. |

By default, the OS applies its creation rules, including the process
mask and any inherited access control lists (ACLs). An explicit `umask`
overrides the process mask for the indicated entries only. The library
never changes the process mask. Parents created by `parents: true` still
use native defaults.

For example, with a process mask of `0o077` and no inherited ACL, copying
a `0o755` program produces `0o700`. With an explicit `umask: 0o000` the
copy receives `0o755`. A `0o600` file stays `0o600` in both cases.
The library finalizes directory modes after copying their children.
See [creation permissions](./reference/directories.md#creation-permissions) for more examples.

Copying does not guarantee preservation of ownership, special mode bits,
ACLs or extended attributes. On Windows, permissions follow native rules.
`chmod` has limited support. Both `chown` and `lchown` only check that the entry exists.
See [Node.js file modes](https://nodejs.org/docs/latest-v24.x/api/fs.html#file-modes).

## Replacement and Failure

| Operation | What a caller can rely on |
| --- | --- |
| Ordinary `write` | Writes directly to the target. Interruption can leave partial contents. |
| Atomic replacement with `atomic: true` and the default flag | Creates an exclusive sibling file, writes and closes it, then renames it over the destination. A final symlink or other non-regular target raises `ERR_FS_ATOMIC_TARGET`. |
| `write` or `writeJsonLines` with `atomic: true, flag: 'wx'` | Publishes the closed sibling with a [hard link](https://man7.org/linux/man-pages/man2/link.2.html) and removes the temporary name. Existing entries cause `EEXIST`, including concurrent creations. Unsupported filesystems report the link error. |
| [Streaming `write`](./reference/write.md#streaming-writes) | Writes each chunk before requesting the next. Ordinary writes may leave a partial file on failure. Atomic writes publish only after the source finishes successfully. |
| `write`, `writeJson` or `writeJsonLines` with `ifChanged: true` | Compares encoded bytes. An identical file keeps its identity and modification time. Another writer can change it after the comparison. [Streaming inputs](./reference/write.md#conditional-streaming-writes) require `atomic: true` and a temporary file for the full output. Without it, the call raises `TypeError` before iteration. |
| Direct copy with `overwrite: true` | Removes the old target before copying the new entry. Failure can leave a partial tree. |
| [Atomic file copy](./reference/directories.md#atomic-and-durable-copies) | Publishes a closed sibling by hard link for exclusive creation or by rename with `overwrite: true`. Applies source permissions and the copy mask. Source contents can change during the read. |
| `rename` | Uses the native operation. Moving between filesystems can fail with `EXDEV`. |
| [`move`](./reference/directories.md#move) | Only `EXDEV` triggers staging beside the destination. Source removal follows publication. A cleanup failure reports both paths and the cause. |
| [`syncTo`](./reference/sync.md#syncto) and `plan.apply()` | Publish individual files by rename. Prune only with explicit consent, preserving excluded entries. Completed operations remain visible on failure. |
| [`batch`](./reference/sync.md#batch) | Records calls without changing storage. A one-use plan applies effective operations in callback order. Writes use atomic replacement. Completed steps remain visible on failure. |

`planChanges()`, `batch()` and `planDeduplication()` allow one `apply()`
attempt per plan. The first call consumes the plan before checking for
cancellation or changes to its inputs. A second call raises `ERR_FS_STALE_PLAN`
even while the first call is still running.

Batch previews inspect the selected entries and their parents. Tree
operations include descendants. Comparisons use entry types, file digests
and stored link targets. Changes to permissions or timestamps alone do
not invalidate a preview. Intermediate links below the working directory
are unsupported. A later step rechecks its inputs against the projected
results of earlier steps. No lock closes the gap between a check and
the operation. After a partial failure, `ERR_FS_BATCH_INCOMPLETE` reports
completed steps, the failed step and the original cause.

On filesystems with [atomic rename](https://man7.org/linux/man-pages/man3/rename.3p.html),
opening an existing destination during an atomic replacement yields either
the old file or the new one. Existing open handles and other hard links
continue to reference the old file. Writers can opt into [cooperative
locks](#cooperative-locks). Storage synchronization requires
[`durable: true`](#durable-writes).

[`update` and `updateJson`](./reference/write.md#update-ordering) share a queue for
each resolved path string within one module instance. The queue covers the
read, callbacks and write. Direct writes, aliases of the same file and
updates in other workers or processes can still race with an update.

Filesystem failures retain their [Node.js error codes](./reference/index.md#error-handling).
Only `ENOENT` from the filesystem counts as missing for `*IfExists`
methods and `remove` with `force: true`. Permission errors, `ENOTDIR`,
malformed JSON and decoder failures propagate. Cancellation via
`AbortSignal` can stop further work. Completed changes remain on disk.

## Hard-link Deduplication

[`planDeduplication()`](./reference/metadata.md#plandeduplication) requires explicit
consent to share one file under multiple names. Candidates must be regular
files with a link count of one and equal device, UID, GID and mode values
from bigint statistics. This also excludes files with links outside the
selected directory. A hard link cannot span filesystems. Native link errors
propagate if a volume or mount does not support the operation.

Only use this strategy where the source's metadata can replace the
destination's. The plan does not compare ACLs, extended attributes or
platform-specific security descriptors. UID, GID and mode can provide
limited information on Windows. In-place edits and permission changes affect
every linked name. An atomic file replacement gives the replaced name a
separate identity again.

Before the first replacement, `apply()` checks all selected files against
the preview, including resolved parent paths, device and inode, link count,
mode, ownership, size, timestamps and SHA-256. Each step creates a temporary
link in a private directory under the destination parent, compares its bytes
against the destination and rechecks the entries before rename. The checks
account for earlier links created by the same plan.

The plan runs serially without locking paths. Coordinate concurrent writers
externally. A stale plan or a second attempt raises `ERR_FS_STALE_PLAN`.
After any completed rename, a later failure raises
`ERR_FS_DEDUPLICATION_INCOMPLETE` with the completed changes and the cause.
There is no rollback or storage synchronization guarantee.

## Cooperative Locks

[`withLock()`](./reference/write.md#withlock) appends `.lock` to the resolved
resource path. It uses [non-recursive `mkdir`](https://nodejs.org/download/release/v24.8.0/docs/api/fs.html#fspromisesmkdirpath-options)
on that name. Only the caller that creates the directory can enter the
callback. `EEXIST` means contention. Other creation errors propagate.
Use a filesystem where concurrent callers see the same directory entries
and only one can create a given name. Verify those properties separately
on shared or network storage.

- The resource can be a file or directory. The lock follows the name
  through replacement. Different hard links and symlink aliases can use
  different locks. A lock on a directory leaves its descendants unlocked.
- Disk contexts coordinate across processes. A memory volume coordinates
  only its own contexts. The synchronous interface makes one attempt.
  Async callers retry until the deadline without a fairness guarantee.
  Acquire multiple resources in a consistent order to avoid circular waits.
- The owner creates a unique empty directory inside the lock. Cleanup
  checks that the lock is still a directory and removes its own marker
  before removing the empty lock. It never recursively deletes entries.
  External changes can still race with these checks. Reserve the lock
  name and keep it out of tree copies, pruning and cleanup operations.
- Process termination can leave a lock, with or without a marker. The
  marker includes a process ID for diagnosis. IDs can be reused, and a
  live owner can pause for any length of time. The library never reclaims
  a lock based on age or process ID. To recover, stop all participants,
  inspect the resource and lock, and remove only a confirmed abandoned
  lock before restarting.

## Durable Writes

[`durable: true`](./reference/write.md#durable-writes) requests synchronization
on the same descriptor that received the bytes. The writer restores any
existing mode bits before [`FileHandle.sync()`](https://nodejs.org/download/release/v24.8.0/docs/api/fs.html#filehandlesync)
or `fsyncSync()`, then closes the descriptor. Atomic writes publish by
rename or link only after both steps succeed. Direct writes expose the
bytes as they arrive.

For `copyTo` and `copyInto`, either `atomic: true` or `durable: true`
requires a regular file after applying the link policy. A durable copy
syncs the destination descriptor after applying copy permissions. With
atomic publication, sync and close must both succeed before rename or
link. A direct copy can leave partial output.

With `durable: true`, [`append`](./reference/write.md#append) and
[`appendJsonLines`](./reference/json.md#appendjsonlines) sync the file once at
the end of each successful input sequence. An interrupted sequence can
leave a partial append. A failed flush reports `published: true` because
the bytes have already been written.

| Platform | Synchronization steps |
| --- | --- |
| Linux and macOS | Sync the file before closing. Sync the containing directory after publication and removal of any temporary name. For parents created by this call, also sync the directory containing each new name, deepest first. |
| Windows | Sync the file only. The writer skips directory synchronization. See [FlushFileBuffers](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-flushfilebuffers). |

On [Linux](https://man7.org/linux/man-pages/man2/fsync.2.html), flushing
the file alone can leave the directory entry unwritten. On
[macOS](https://developer.apple.com/library/archive/documentation/System/Conceptual/ManPages_iPhoneOS/man2/fsync.2.html),
the writer uses ordinary `fsync`. Filesystems and devices can differ in
how much data survives a power failure. A failed directory sync, including
an unsupported operation, raises [`WriteFinalizationError`](./reference/write.md#writefinalizationerror)
with `published: true`. Cancellation after publication does not interrupt
cleanup or synchronization.

An `'unchanged'` result leaves the destination and its directory unsynced
by this call. Conditional streams flush the temporary file before comparing
it with the destination.

## JSON Lines

The [JSON Lines format](https://jsonlines.org/) uses UTF-8 and one valid
JSON value per line. Both writers emit LF on every platform. The reader
accepts CRLF and a complete final value without LF. A blank line, invalid
UTF-8, a BOM or an incomplete value fails at that record. The optional
byte limit excludes the line ending. [Appending](./reference/json.md#appendjsonlines)
can supply a missing separator. It provides no locking or rollback.

## Traversal and Links

The [WHATWG File System Standard](https://fs.spec.whatwg.org/) defines
web handles with a `kind` of `file` or `directory`. A `WalkEntry` describes
an entry at visit time. Its `type` is `file`, `directory`, `symlink` or
`other`. The [link policy](./reference/search.md#symbolic-link-policies) determines
whether `walk` and copies preserve links (the default), skip them or follow
their targets. Following a cycle in the current directory chain raises
`ELOOP`. `stat` follows links and `lstat` inspects the link itself.
`lstatIfExists`, `isSymlink`, `lutimes` and `lchown` also operate on the
final entry. `sameFile` follows links and compares the device and inode
of each target, which can change between the two lookups.

Use `/` in patterns on all platforms. The matching base depends on the operation.

| Operation | Pattern engine | Base for exclusions |
| --- | --- | --- |
| `glob` by default | [Node.js glob](https://nodejs.org/docs/latest-v24.x/api/fs.html#fspromisesglobpattern-options), including its dotfile and link behavior | `pwd` |
| Restricted `glob` | `path.matchesGlob` on checked entries | `pwd` |
| `walk` | [`path.matchesGlob`](https://nodejs.org/download/release/v24.22.3/docs/api/path.html#pathmatchesglobpath-pattern) | The starting directory |
| `directorySize`, `findDuplicates` and `planDeduplication` | `path.matchesGlob` | The selected directory |
| `copyTo` and `copyInto` | `path.matchesGlob` | The source directory for descendants and the basename for the source itself |
| Snapshot, `watchChanges`, manifest, portability and sync scans | `path.matchesGlob` | The selected directory on each side |

[`directorySize`](./reference/metadata.md#directorysize) and [`findDuplicates`](./reference/metadata.md#findduplicates)
skip symbolic links and count regular files by device and inode after
exclusions. The size is the logical byte length. Duplicate reports keep
the first included path per file in JavaScript code unit order. A matching
SHA-256 digest still requires a byte comparison. Concurrent changes can
invalidate the observations between these steps.

[Directory snapshots](./reference/sync.md#snapshot) preserve links and sort paths
by JavaScript code unit order. Manifests sort after converting native
separators to `/`. Verification compares entries by name without resolving
paths from the input document.

[Watch notifications](./reference/watch.md#watch) inherit [native limitations](https://nodejs.org/docs/latest-v24.x/api/fs.html#caveats).
A queue overflow, a missing filename or a notification naming the watched
directory itself requests a rescan. The host can also miss events silently.
One notification cannot establish a rename.

[`watchChanges()`](./reference/watch.md#watchchanges) subscribes before capturing
the initial directory snapshot. A missing root raises `ENOENT`. A file or
symbolic link at the root raises `ENOTDIR`. Scans record descendant links
without following them. Output paths are relative to `pwd`.

- Notifications, including overflow and unknown names, schedule a scan
  after a quiet period. An optional `rescanInterval` also checks for
  changes when notifications are silent or continuous.
- Only one scan runs at a time. Notifications during a scan request
  another comparison. Between reads, the watcher retains the last
  snapshot and a pending scan request. It skips empty differences.
- A child can disappear or change type during a scan. The watcher retries
  the listing once on a descendant `ENOENT`, `ENOTDIR` or `EISDIR`.
  A persistent failure or a native watcher error ends the subscription.
  Periodic checks require a working watcher.
- Batches report observed state. Intermediate writes can collapse into a
  single change or leave no difference. With the default metadata comparison,
  equal-sized edits that preserve the timestamp can go undetected.

[Portability checks](./reference/search.md#checkportability) apply the same
[Windows filename rules](https://learn.microsoft.com/en-us/windows/win32/fileio/naming-a-file#naming-conventions)
and sibling case checks on all platforms. They identify potential
conflicts without predicting every filesystem's behavior.

## Following Files

[`tail`](./reference/read.md#tail) and [`tailJsonLines`](./reference/json.md#tailjsonlines)
read regular files on the selected volume. Finite reads include a final
unterminated line. In follow mode, LF completes a record. An unfinished
record survives appends, including split UTF-8 characters and CRLF.

The reader follows the resolved name. Directory notifications wake it early.
Periodic checks continue if notifications are lost or unavailable. A missing
path in follow mode waits for creation. Other lookup and read errors propagate.

- Replacement is detected by comparing the open file's device and inode
  with the named entry and checking the open file's link count. The reader
  drains completed lines up to the old size observed at rotation.
- On Windows, [renaming over an open file](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/ntifs/ns-ntifs-_file_rename_information#remarks)
  can fail with `EPERM`. A reader in follow mode keeps the file open between
  reads. To rotate the log, rename it to an unused path before creating the
  next file. The original path can be absent between these operations.
- Shrinkage below the read position or a change in the sampled bytes
  immediately before that position (up to 64 bytes) restarts reading at zero.
  Replacement and truncation both discard any partial record.
- Multiple rotations between checks, rewrites with an identical sample
  and writes to an old handle after rotation can escape detection. In-place
  changes to the sample can cause a replay. Consumers that need to detect
  gaps or duplicates should include record identifiers.

## JavaScript and JSON

- Most asynchronous I/O uses [ECMAScript](https://262.ecma-international.org/)
  promises and async iterators. `sync.readLines` and `sync.walk` return
  iterators. `sync.glob` returns an array.
- [`open`](./reference/read.md#open) returns a native Node.js `FileHandle`.
  The caller closes the handle explicitly or disposes of it with `await using`.
- [`createReadStream`](./reference/read.md#createreadstream) returns a native
  [Node.js file stream](https://nodejs.org/docs/latest-v24.x/api/fs.html#fscreatereadstreampath-options).
  Both byte offsets are inclusive. The stream opens the resolved path for
  reading and closes its own file descriptor.
- [`createWriteStream`](./reference/read.md#createwritestream) checks an already
  aborted signal before opening the path. It returns a native write stream
  that owns its descriptor. Later cancellation can leave partial output.
- [`openBlob`](./reference/read.md#openblob) uses [Node.js `fs.openAsBlob`](https://nodejs.org/docs/latest-v24.x/api/fs.html#fsopenasblobpath-options).
  This API returns a promise. Node.js checks file metadata synchronously
  when creating the Blob and before each read to detect changes.
- [Temporary contexts](./reference/contexts.md#tempdir) support
  [explicit resource management](https://tc39.es/proposal-explicit-resource-management/).
  `await using` and `using` dispose of the owning context on block exit,
  including on exceptions. With a plain `const` the caller must dispose
  of the context explicitly.
- [Temporary files](./reference/contexts.md#tempfile) use exclusive creation and the
  same disposal protocol. Cleanup compares the open file's device and inode
  with the directory entry before closing and unlinking. Another process
  can change the path between the check and removal.
- The [JSON methods](./reference/json.md#readjson) use UTF-8 and
  [RFC 8259](https://www.rfc-editor.org/rfc/rfc8259) JSON with JavaScript's
  `JSON.parse` and `JSON.stringify` semantics. Parsing returns `unknown`
  unless a decoder validates or transforms the value. Serialization
  finishes before the writer opens the destination.

## Verification

The [CI workflow](../.github/workflows/ci.yml) runs the build, lint and
test suite on Linux, macOS and Windows with Node.js 24.8.0 and the latest
24.x release. POSIX mode assertions run on Linux and macOS.

Linux and Windows use a separate job for each Node.js version. A single
`macos-26-intel` runner checks both versions in sequence on macOS,
with a fresh `npm ci` for each.
Both versions must pass. New pushes to `develop` and updates to a pull
request cancel earlier CI runs for the same branch or pull request.

| Behavior | Tests |
| --- | --- |
| Shared storage behavior, volume isolation and native-only operations | [Adapter contract](../src/adapters/contract.test.ts), [memory volumes](../src/memory.test.ts) |
| Paths, spelling, file handles and link resolution | [Contexts](../src/file-system.test.ts), [realpath](../src/operations/realpath.test.ts) |
| Restricted contexts, search boundaries and link targets | [Restricted paths](../src/adapters/restricted.test.ts) |
| Line endings, decoding, file handle closure, byte ranges, stream pipelines and file-backed Blobs | [readLines, createReadStream and openBlob](../src/operations/read.test.ts) |
| Direct stream output, positioning, descriptor ownership and cancellation | [createWriteStream](../src/operations/streams.test.ts) |
| File digests, short reads and byte comparisons | [hash and equals](../src/operations/content.test.ts) |
| Logical directory sizes, hard links and duplicate groups | [Directory scans](../src/operations/directory-scan.test.ts), [adapter contract](../src/adapters/contract.test.ts) |
| Hard-link eligibility, stale previews and partial replacement | [Deduplication](../src/operations/deduplication.test.ts), [adapter contract](../src/adapters/contract.test.ts) |
| Update ordering, callback failures and cancellation | [update and updateJson](../src/operations/update.test.ts) |
| Interprocess exclusion, timeouts, owner changes and recovery | [withLock](../src/operations/lock.test.ts), [adapter contract](../src/adapters/contract.test.ts) |
| Creation masks, copying, streaming writes and replacement | [mkdir](../src/operations/mkdir.test.ts), [copy](../src/operations/copy.test.ts), [atomic copy](../src/operations/atomic-copy.test.ts), [write](../src/operations/write.test.ts) |
| File and directory sync, cleanup and failures after publication | [Durable writes](../src/operations/durable.test.ts), [write finalization](../src/operations/write-finalization.test.ts) |
| Links, patterns and deletion | [walk](../src/operations/walk.test.ts), [glob](../src/operations/glob.test.ts), [remove](../src/operations/remove.test.ts) |
| JSON and disposal | [JSON](../src/operations/json.test.ts), [temporary contexts](../src/temp-dir.test.ts) |
| Exclusive creation, successive writes and cleanup after errors or renames | [tempFile](../src/operations/temp-file.test.ts) |
| Ancestor lookup, hard links, timestamps and capacity | [File operations](../src/operations/file-operations.test.ts) |
| Cross-device staging and source cleanup | [move](../src/operations/move.test.ts) |
| Deterministic listings and manifest validation | [Snapshots](../src/operations/snapshot.test.ts) |
| Preview, pruning, cancellation and resuming after failure | [Directory synchronization](../src/operations/sync.test.ts) |
| Ordered previews, stale inputs and partial application | [Batch operations](../src/operations/batch.test.ts) |
| Event delivery, overflow, change batches, periodic scans and disposal | [watch and watchChanges](../src/operations/watch.test.ts), [adapter contract](../src/adapters/contract.test.ts) |
| Recent lines, rotation and cancellation | [tail](../src/operations/tail.test.ts) and [adapter contracts](../src/adapters/contract.test.ts) |
| Cross-platform filename diagnostics | [checkPortability](../src/operations/portability.test.ts) |
