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

## Deferred Design Work

The following proposals have no target release. The option names are
provisional. See the [API reference](../readme.md#api-reference) for
the options available today.

### Restricting Paths to a Directory

Today, a [directory context](./standards.md#directory-contexts-and-paths)
accepts absolute paths, and `..` or a symbolic link can lead outside `pwd`.
An opt-in `restricted` mode could help applications catch accidental access
outside a project directory.

Decide how the restriction applies to derived contexts, both endpoints of
a copy or rename, and links in intermediate directories. Document what
happens if a path changes during an operation before making any isolation
guarantees.

### Durable Writes

[Atomic replacement](./standards.md#replacement-and-failure) controls what
readers see during a write. A separate `durable` option could let callers
request stronger guarantees after a power loss.

Define when `write` and `writeJson` sync the file and parent directory on
each supported platform. Specify how callers can distinguish a failure
before replacement from a sync failure after the new file is already visible.
