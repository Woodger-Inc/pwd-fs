# Roadmap

The [4.2.0 release notes](../CHANGELOG.md#420---2026-12-20) cover the changes
since 4.1.0. For upgrades from 3.x, start with the
[4.0 migration guide](./migration-3-to-4.md).

## In Development for 4.3

These features are implemented on the development branch. See the
[unreleased changes](../CHANGELOG.md#unreleased) for updates to the
TypeScript interfaces.

### Conditional Streaming Writes

[`write()`](../readme.md#conditional-streaming-writes) now supports
`ifChanged: true` for atomic streaming writes. It consumes the source once
and compares the closed temporary file in blocks before replacing the
destination. The API guide includes the algorithm and disk space requirements.

### File Handles, Write Streams and Temporary Files

- [`open()`](../readme.md#open) returns a native Node.js `FileHandle`
  for positional I/O, truncation and synchronization. The caller owns
  the handle and can close it with `await using`.
- [`createWriteStream()`](../readme.md#createwritestream) provides a native
  destination for `pipeline()`. Choose it for direct output or use
  [`write()`](../readme.md#stream-pipelines) for atomic publication.
- [`tempFile()`](../readme.md#tempfile) creates a unique working file in
  the calling directory. Use `await using` or `using` to close and remove
  the file on scope exit.

## Proposed Releases

The versions below describe the proposed order of work. Method names and
release targets may change. Each step should follow the existing
[platform guarantees](./standards.md) on Linux, macOS and Windows.

### 4.4 — File Operations and Project Discovery

- Add `move()` for moves across filesystems. Keep [`rename()`](../readme.md#rename)
  available for callers who need native rename semantics. On `EXDEV`,
  complete the copy before removing the source. Define how to report a
  successful copy followed by a failed removal.
- Add `link()` for hard links, `truncate()` for file length, `utimes()` for
  timestamps and `statfs()` for filesystem capacity.
- Let `findUp()` locate a project marker such as `package.json` by walking
  up from the current context to a caller-defined boundary.

### 4.5 — Directory Snapshots and Verification

- Use `snapshot()` to record relative paths, entry types and selected
  metadata. Support content hashes when byte-level verification matters.
- Compare two snapshots with `diff()` to identify additions, removals,
  modifications and changes in entry type.
- Export a reproducible `manifest()` for build output and use `verify()`
  to report missing, unexpected or modified files.

The same comparison can drive a preview or an incremental copy. A watcher
can request a fresh snapshot after it misses events.

```text
   Source tree        Destination tree
        |                     |
        v                     v
    snapshot()            snapshot() <--- watch() requests a rescan
        |                     |
        +----------+----------+
                   |
                   v
                 diff()
                   |
                   v
             planChanges()
                   |
          +--------+--------+
          |                 |
          v                 v
    Preview changes    Apply changes
```

### 4.6 — Incremental Directory Synchronization

- Preview the paths to create, update or remove with `planChanges()`
  without writing to disk. Let callers inspect and apply the same plan.
- Use `syncTo()` to copy only changed entries into another context.
  Keep destination-only entries by default. Require explicit pruning
  and protect excluded paths from removal.
- Define how to handle changes since the preview, report partial progress
  and resume after cancellation.

### 4.7 — File Watching

Expose `watch()` as a cancellable async iterator of changes relative to
the context. Report a rename only when both paths can be identified.
If events are lost or a queue overflows, signal the need for a rescan
and let callers reconcile snapshots with `diff()`.

### 4.8 — Portability Checks

Use `checkPortability()` to identify names that may conflict when a tree
moves between platforms. Start with case collisions, reserved Windows
names, trailing dots and trailing spaces. Report the affected paths and
reasons so build scripts and a possible CLI can use the same checks.

### 5.0 — Filesystem Adapters and Batches

- Separate the directory context from the storage implementation. Add an
  in-memory filesystem for tests and run the shared contract suite against
  both adapters. Define which path, link and error semantics carry over
  and how to expose features specific to native handles.
- Support `batch()` for related operations. Specify how a preview sees
  earlier changes in the same batch and how to report a partial failure
  during application. Per-file atomic replacement does not guarantee
  atomicity across a whole tree.

## Runtime Dependencies

A runtime dependency should solve a fundamental, well-defined problem.
For example, a mature streaming codec can provide a compression format
that Node.js lacks. Evaluate its correctness, maintenance, platform
coverage and transitive dependencies. Keep path resolution, error
handling, cancellation and resource ownership consistent in `pwd-fs`.

## Deferred Design Work

These proposals need separate design decisions and have no target release.

### Other Operations Under Consideration

- Evaluate `opendir()`, `lutimes()` and `lchown()` for callers that need
  direct access to directory handles and symbolic link metadata.
- Consider `readJsonLines()`, `writeJsonLines()`, `readRange()` and `tail()`
  for processing large files. Define how to handle incomplete records.
- Evaluate helpers such as `touch()`, `size()` and `append()` against the
  existing API. [`write()`](../readme.md#write) already supports `flag: 'a'`.
- Specify how `deduplicate()` would verify identical content and how
  `lock()` would handle abandoned locks on each supported platform.

### Restricting Paths to a Directory

Today, a [directory context](./standards.md#directory-contexts-and-paths)
accepts absolute paths, and `..` or a symbolic link can lead outside `pwd`.
An opt-in `restricted` mode could help applications catch accidental access
outside a project directory.

Decide how the restriction applies to derived contexts, both endpoints of
a copy or rename, and links in intermediate directories. Document what
happens if a path changes during an operation before making any isolation
guarantees.

### Atomic Writes and Durability

The current [atomic write](../readme.md#atomic-writes) implementation writes
and closes a temporary file in the destination directory, then calls
`rename()` to replace the destination. The [current guarantees](./standards.md#replacement-and-failure)
cover what readers see during replacement. The proposed `durable` option
would address data loss after a power failure.

```ts
// Proposed API. Only `atomic` is available today.
await fs.writeJson('config.json', config, {
  atomic: true,
  durable: true
});
```

- `atomic` controls visibility. On filesystems that support atomic replacement,
  readers opening the destination see either the complete old file or the
  complete new file. See [POSIX `rename()`](https://man7.org/linux/man-pages/man3/rename.3p.html).
- `durable` would request synchronization with persistent storage, subject
  to platform and filesystem support. On Linux, persisting the replacement
  also requires syncing the parent directory. See [Linux `fsync()`](https://man7.org/linux/man-pages/man2/fsync.2.html).

Define the synchronization steps for `write` and `writeJson` on each supported
platform. Specify how callers can distinguish a failure before replacement
from a sync failure after the new file is already visible.

## Implemented in 4.2

The async interface supports streaming reads and writes.

- [`createReadStream()`](../readme.md#createreadstream) returns a Node.js
  file stream for a whole file or a byte range.
- [`write()`](../readme.md#streaming-writes) accepts an iterable, an async
  iterable or a Node.js `Readable`. The synchronous interface still accepts
  a single string or byte array.

See [stream pipelines](../readme.md#stream-pipelines) for a complete
example that reads a log, compresses it and publishes the archive atomically.

## Implemented in 4.1

Five methods are available on both the asynchronous and synchronous interfaces.

- [`readLines()`](../readme.md#readlines) reads text one line at a time.
- [`update()`](../readme.md#update) and [`updateJson()`](../readme.md#updatejson)
  transform existing files.
- [`hash()`](../readme.md#hash) computes a file digest and
  [`equals()`](../readme.md#equals) compares two files byte for byte.

The async interface also provides [`openBlob()`](../readme.md#openblob)
for passing a file-backed `Blob` to `FormData` and other Web APIs.

## Release Checks

- Verify the release candidate across the [CI matrix](../.github/workflows/ci.yml).
  Check path casing, symbolic links and atomic replacement on Linux, macOS
  and Windows, plus creation masks and executable bits on POSIX.
- Build the npm archive and run the [Quick Start](../readme.md#quick-start)
  in a clean TypeScript project on Node.js 24.8.0. Confirm that the example
  compiles against the packaged declarations and prints `Hello world`.
- Update the version in [package.json](../package.json) and the
  [lockfile](../package-lock.json) together. Cross-check the
  [release notes](../CHANGELOG.md) against the [API reference](../readme.md#api-reference)
  before publishing.
