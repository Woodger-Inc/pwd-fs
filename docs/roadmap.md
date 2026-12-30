# Roadmap

The [4.3.3 release notes](../CHANGELOG.md#433---2026-12-30) cover the documentation
and npm metadata changes since 4.3.2. For upgrades from 3.x, start with the
[4.0 migration guide](./migration-3-to-4.md).

## Implemented in 4.3.2

- [Restricted contexts](./reference/contexts.md#restricted-contexts) keep an optional
  fixed `root` across `at()`, `sync` and temporary directories on disk and
  in memory. See [path checks and limitations](./standards.md#restricted-contexts).
- The first call to [`createMemoryFs()`](./reference/contexts.md#creatememoryfs)
  loads `memfs`. Applications that only use disk storage avoid loading it.
- [Atomic creation](./reference/write.md#atomic-writes) publishes a complete file
  under a new name and fails if a concurrent writer takes that name first.
- [Durable writes](./reference/write.md#durable-writes) request storage synchronization
  on both interfaces. [WriteFinalizationError](./reference/write.md#writefinalizationerror)
  reports whether the new contents were published. See the
  [platform guarantees](./standards.md#durable-writes).
- [`append()`](./reference/write.md#append) and [`appendJsonLines()`](./reference/json.md#appendjsonlines)
  support `durable: true` for a complete batch of chunks or records.
- [Atomic and durable copies](./reference/directories.md#atomic-and-durable-copies)
  publish a single regular file with `copyTo()` or `copyInto()`. Callers
  can request exclusive creation or replacement.
- [`withLock()`](./reference/write.md#withlock) coordinates callbacks across
  cooperating processes on disk and across contexts on one memory volume.
  See [lock ownership and recovery](./standards.md#cooperative-locks).
- [`append()`](./reference/write.md#append), [`touch()`](./reference/write.md#touch),
  `readBufferIfExists()`, [`readRange()`](./reference/read.md#readrange) and
  [`opendir()`](./reference/directories.md#opendir) cover common file and directory work.
- `size()` and [`sameFile()`](./reference/metadata.md#samefile) inspect the target.
  `lstatIfExists()`, `isSymlink()`, `lutimes()` and `lchown()` work with
  the final entry itself.
- [JSON Lines](./reference/json.md#json-lines) supports incremental reading, writing
  and appending with a decoder and an optional byte limit on input lines.
- [`tail()`](./reference/read.md#tail) and [`tailJsonLines()`](./reference/json.md#tailjsonlines)
  read recent lines and optionally follow a growing file across truncation
  and rotation. See [following files](./standards.md#following-files) for limits.
- [`watchChanges()`](./reference/watch.md#watchchanges) compares directory snapshots
  after bursts of notifications. Optional periodic scans detect persistent
  changes even when the host misses an event.
- [`directorySize()`](./reference/metadata.md#directorysize) sums logical file lengths.
  [`findDuplicates()`](./reference/metadata.md#findduplicates) reports byte-identical
  copies. Both scans count hard links once and skip symbolic links.
- [`planDeduplication()`](./reference/metadata.md#plandeduplication) previews hard-link
  replacements and estimates the logical bytes in redundant copies. A one-use
  plan rechecks the files and reports completed replacements on failure.

## Implemented in 4.3.1

### Filesystem Adapters

[`createMemoryFs()`](./reference/contexts.md#creatememoryfs) creates an isolated
`memfs` volume. It shares the same directory API as `createFs()` through
internal storage adapters. The [contract suite](../src/adapters/contract.test.ts)
exercises both adapters. See [storage guarantees](./standards.md#storage-adapters)
for volume boundaries and native handle support.

### Batch Operations

[`batch()`](./reference/sync.md#batch) records related operations through a callback.
Each step sees earlier changes in the preview. The one-use plan rechecks
its inputs and reports completed operations on a partial failure. Individual
writes use atomic replacement. The batch has no rollback.

## Implemented in 4.3.0

### Conditional Streaming Writes

[`write()`](./reference/write.md#conditional-streaming-writes) now supports
`ifChanged: true` for atomic streaming writes. It consumes the source once
and compares the closed temporary file in blocks before replacing the
destination. The API guide includes the algorithm and disk space requirements.

### File Handles, Write Streams and Temporary Files

- [`open()`](./reference/read.md#open) returns a native Node.js `FileHandle`
  for positional I/O, truncation and synchronization. The caller owns
  the handle and can close it with `await using`.
- [`createWriteStream()`](./reference/read.md#createwritestream) provides a native
  destination for `pipeline()`. Choose it for direct output or use
  [`write()`](./reference/read.md#stream-pipelines) for atomic publication.
- [`tempFile()`](./reference/contexts.md#tempfile) creates a unique working file in
  the calling directory. Use `await using` or `using` to close and remove
  the file on scope exit.

### File Operations and Project Discovery

- [`move()`](./reference/directories.md#move) falls back to a staged copy on `EXDEV`.
  [`rename()`](./reference/directories.md#rename) retains native filesystem behavior.
- [`link()`](./reference/links.md#link), [`truncate()`](./reference/write.md#truncate),
  [`utimes()`](./reference/links.md#utimes) and [`statfs()`](./reference/metadata.md#statfs)
  cover hard links, file length, timestamps and filesystem capacity.
- [`findUp()`](./reference/search.md#findup) searches for a named entry from the
  current context through an optional ancestor.

### Directory Snapshots and Verification

[`snapshot()`](./reference/sync.md#snapshot) records relative paths, entry types
and optional file hashes. [`diff()`](./reference/sync.md#diff) identifies added,
removed and modified entries and changes in type. A reproducible
[`manifest()`](./reference/sync.md#manifest) lets [`verify()`](./reference/sync.md#verify)
check a build artifact against a saved listing.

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

### Incremental Directory Synchronization

[`planChanges()`](./reference/sync.md#planchanges) previews a one-way directory
sync and rechecks both trees before applying it. [`syncTo()`](./reference/sync.md#syncto)
copies changed entries immediately. Both preserve destination-only entries
by default. Explicit pruning protects excluded paths. A new plan can resume
work after a partial failure.

### File Watching and Portability

- [`watch()`](./reference/watch.md#watch) provides a cancellable async iterator.
  An overflow or an unidentified path requests a fresh scan.
- [`checkPortability()`](./reference/search.md#checkportability) reports sibling
  case collisions, Windows device names, invalid characters and names
  ending with dots or spaces.

## Runtime Dependencies

A runtime dependency should solve a fundamental, well-defined problem.
For example, a mature streaming codec can provide a compression format
that Node.js lacks. Evaluate its correctness, maintenance, platform
coverage and transitive dependencies. Keep path resolution, error
handling, cancellation and resource ownership consistent in `pwd-fs`.

## Implemented in 4.2

The async interface supports streaming reads and writes.

- [`createReadStream()`](./reference/read.md#createreadstream) returns a Node.js
  file stream for a whole file or a byte range.
- [`write()`](./reference/write.md#streaming-writes) accepts an iterable, an async
  iterable or a Node.js `Readable`. The synchronous interface still accepts
  a single string or byte array.

See [stream pipelines](./reference/read.md#stream-pipelines) for a complete
example that reads a log, compresses it and publishes the archive atomically.

## Implemented in 4.1

Five methods are available on both the asynchronous and synchronous interfaces.

- [`readLines()`](./reference/read.md#readlines) reads text one line at a time.
- [`update()`](./reference/write.md#update) and [`updateJson()`](./reference/json.md#updatejson)
  transform existing files.
- [`hash()`](./reference/metadata.md#hash) computes a file digest and
  [`equals()`](./reference/metadata.md#equals) compares two files byte for byte.

The async interface also provides [`openBlob()`](./reference/read.md#openblob)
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
  [release notes](../CHANGELOG.md) against the [API reference](./reference/index.md)
  before publishing.
