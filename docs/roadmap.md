# Roadmap

The [4.1.0 release notes](../CHANGELOG.md#410---2026-12-20) cover the changes
since 4.0.0. For upgrades from 3.x, start with the
[4.0 migration guide](./migration-3-to-4.md).

## Implemented for 4.2

The [unreleased changes](../CHANGELOG.md#unreleased) add two ways to
work with streams on the async interface.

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

## Proposed for 4.3

### Conditional Streaming Writes

Today, `write()` rejects streaming sources with `ifChanged: true` before
iteration. A one-shot source cannot be replayed after comparing it with
the destination. For atomic writes, we could stage the bytes once and
compare the closed temporary file with the destination in blocks.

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

This would preserve the original file and its modification time on a match.
Even an unchanged write would need disk space for the full output. On error
or cancellation before the rename, the writer would remove the temporary
file. The comparison would provide no lock against concurrent writers.

## Deferred Design Work

These proposals need separate design decisions and have no target release.

- **File watching with `watch()`.** Define how to report changes across
  platforms, handle renames and stop watching when the caller cancels.
- **Moving between filesystems with `move()`.** When [`rename()`](../readme.md#rename)
  fails with `EXDEV`, decide when it is safe to remove the source and how to
  report a successful copy followed by a failed removal.
- **Change preview.** Let callers see which paths an operation would create,
  modify or remove without writing to disk. Decide how later operations in a
  preview should see earlier changes.
- **In-memory filesystem.** Let tests use the same `FileSystem` interface
  without touching disk. Define which path, link and error semantics the
  implementation must reproduce.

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
