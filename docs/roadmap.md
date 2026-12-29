# Roadmap

The [4.3.1 release notes](../CHANGELOG.md#431---2026-12-22) cover the changes
since 4.3.0. For upgrades from 3.x, start with the
[4.0 migration guide](./migration-3-to-4.md).

## Implemented Since 4.3.1

- Disk contexts load `memfs` only when the application first calls
  [`createMemoryFs()`](../readme.md#creatememoryfs).
- [Atomic creation](../readme.md#atomic-writes) publishes a complete file
  under a new name and fails if a concurrent writer takes that name first.
- [Durable writes](../readme.md#durable-writes) request storage synchronization
  on both interfaces. [WriteFinalizationError](../readme.md#writefinalizationerror)
  reports whether the new contents were published. See the
  [platform guarantees](./standards.md#durable-writes).
- [`append()`](../readme.md#append) and [`appendJsonLines()`](../readme.md#appendjsonlines)
  support `durable: true` for a complete batch of chunks or records.
- [Atomic and durable copies](../readme.md#atomic-and-durable-copies)
  publish a single regular file with `copyTo()` or `copyInto()`. Callers
  can request exclusive creation or replacement.
- [`withLock()`](../readme.md#withlock) coordinates callbacks across
  cooperating processes on disk and across contexts on one memory volume.
  See [lock ownership and recovery](./standards.md#cooperative-locks).
- [`append()`](../readme.md#append), [`touch()`](../readme.md#touch),
  `readBufferIfExists()`, [`readRange()`](../readme.md#readrange) and
  [`opendir()`](../readme.md#opendir) cover common file and directory work.
- `size()` and [`sameFile()`](../readme.md#samefile) inspect the target.
  `lstatIfExists()`, `isSymlink()`, `lutimes()` and `lchown()` work with
  the final entry itself.
- [JSON Lines](../readme.md#json-lines) supports incremental reading, writing
  and appending with a decoder and an optional byte limit on input lines.
- [`tail()`](../readme.md#tail) and [`tailJsonLines()`](../readme.md#tailjsonlines)
  read recent lines and optionally follow a growing file across truncation
  and rotation. See [following files](./standards.md#following-files) for limits.
- [`watchChanges()`](../readme.md#watchchanges) compares directory snapshots
  after bursts of notifications. Optional periodic scans detect persistent
  changes even when the host misses an event.
- [`directorySize()`](../readme.md#directorysize) sums logical file lengths.
  [`findDuplicates()`](../readme.md#findduplicates) reports byte-identical
  copies. Both scans count hard links once and skip symbolic links.
- [`planDeduplication()`](../readme.md#plandeduplication) previews hard-link
  replacements and estimates the logical bytes in redundant copies. A one-use
  plan rechecks the files and reports completed replacements on failure.

## Implemented in 4.3.1

### Filesystem Adapters

[`createMemoryFs()`](../readme.md#creatememoryfs) creates an isolated
`memfs` volume. It shares the same directory API as `createFs()` through
internal storage adapters. The [contract suite](../src/adapters/contract.test.ts)
exercises both adapters. See [storage guarantees](./standards.md#storage-adapters)
for volume boundaries and native handle support.

### Batch Operations

[`batch()`](../readme.md#batch) records related operations through a callback.
Each step sees earlier changes in the preview. The one-use plan rechecks
its inputs and reports completed operations on a partial failure. Individual
writes use atomic replacement. The batch has no rollback.

## Implemented in 4.3.0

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

### File Operations and Project Discovery

- [`move()`](../readme.md#move) falls back to a staged copy on `EXDEV`.
  [`rename()`](../readme.md#rename) retains native filesystem behavior.
- [`link()`](../readme.md#link), [`truncate()`](../readme.md#truncate),
  [`utimes()`](../readme.md#utimes) and [`statfs()`](../readme.md#statfs)
  cover hard links, file length, timestamps and filesystem capacity.
- [`findUp()`](../readme.md#findup) searches for a named entry from the
  current context through an optional ancestor.

### Directory Snapshots and Verification

[`snapshot()`](../readme.md#snapshot) records relative paths, entry types
and optional file hashes. [`diff()`](../readme.md#diff) identifies added,
removed and modified entries and changes in type. A reproducible
[`manifest()`](../readme.md#manifest) lets [`verify()`](../readme.md#verify)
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

[`planChanges()`](../readme.md#planchanges) previews a one-way directory
sync and rechecks both trees before applying it. [`syncTo()`](../readme.md#syncto)
copies changed entries immediately. Both preserve destination-only entries
by default. Explicit pruning protects excluded paths. A new plan can resume
work after a partial failure.

### File Watching and Portability

- [`watch()`](../readme.md#watch) provides a cancellable async iterator.
  An overflow or an unidentified path requests a fresh scan.
- [`checkPortability()`](../readme.md#checkportability) reports sibling
  case collisions, Windows device names, invalid characters and names
  ending with dots or spaces.

## Runtime Dependencies

A runtime dependency should solve a fundamental, well-defined problem.
For example, a mature streaming codec can provide a compression format
that Node.js lacks. Evaluate its correctness, maintenance, platform
coverage and transitive dependencies. Keep path resolution, error
handling, cancellation and resource ownership consistent in `pwd-fs`.

## Deferred Design Work

These proposals need separate design decisions and have no target release.

### Restricting Paths to a Directory

Today, a [directory context](./standards.md#directory-contexts-and-paths)
accepts absolute paths, and `..` or a symbolic link can lead outside `pwd`.
An opt-in `restricted` mode could help applications catch accidental access
outside a project directory.

Decide how the restriction applies to derived contexts, both endpoints of
a copy or rename, and links in intermediate directories. Document what
happens if a path changes during an operation before making any isolation
guarantees.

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
