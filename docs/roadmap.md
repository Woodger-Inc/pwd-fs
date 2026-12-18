# Roadmap

The next milestone is `pwd-fs` 4.0. The [changelog](../CHANGELOG.md#unreleased)
tracks changes already implemented. The [migration guide](./migration-3-to-4.md)
explains how to move an application from 3.x to 4.0.

## Preparing 4.0 for Release

- Verify the release candidate across the [CI matrix](../.github/workflows/ci.yml).
  Check path casing, symbolic links and atomic replacement on Linux, macOS
  and Windows, plus creation masks and executable bits on POSIX.
- Build the npm archive and run the [Quick Start](../readme.md#quick-start)
  in a clean TypeScript project on Node.js 24.8.0. Confirm that the example
  compiles against the packaged declarations and prints `Hello world`.
- Update the version in [package.json](../package.json) and the
  [lockfile](../package-lock.json) together. Cross-check the 4.0 release
  notes against the migration guide before publishing.

## Proposals for 4.1

These methods are candidates for 4.1. The [API reference](../readme.md#api-reference)
describes what callers can use today.

- `readLines()` would let callers iterate over a text file one line at a time
  without loading the entire file into memory.
- `openBlob()` would return a file-backed `Blob` for use with APIs that accept blobs.
- `update()` and `updateJson()` would read a file, apply a caller-provided
  transformation to its contents or parsed JSON value, and write the result.
- `hash()` would compute a digest of a file's contents. `equals()` would
  compare two files byte for byte.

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
