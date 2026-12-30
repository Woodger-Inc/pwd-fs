# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Release versions use [Semantic Versioning](https://semver.org/spec/v2.0.0.html)
identifiers.

Historical entries were reconstructed from the tagged Git history. Release
dates correspond to the commits referenced by those tags.

## [Unreleased]

## [4.3.3] - 2026-12-30

This patch updates documentation and npm metadata. The public API,
runtime behavior, dependencies and minimum Node.js version (24.8.0)
remain unchanged.

### Added

- The npm package and README now link to the [project homepage](https://woodger.org/pwd-fs).
- The README shows which Node.js versions CI tests on Linux, macOS and Windows.

### Changed

- Moved the full [API reference](https://github.com/Woodger-Inc/pwd-fs/blob/main/docs/reference/index.md)
  from the README to ten topic pages under `docs/reference/`. The index
  groups methods by task. Update bookmarks to individual README sections
  using the index or the [online API reference](https://woodger.org/pwd-fs/reference).
- Replaced `docs/examples/` with links to the [online examples](https://woodger.org/pwd-fs/examples).

## [4.3.2] - 2026-12-29

The minimum Node.js version remains 24.8.0. If you implement or mock
`FileSystem` or `FileSystemSync`, add the new methods below. Only
`FileSystem` adds `tail()`, `tailJsonLines()` and `watchChanges()`.

### Added

- `createFs()`, `createTempFs()` and `createMemoryFs()` accept
  `{ restricted: true }` to keep derived contexts within a fixed `root`.
  Both interfaces reject paths that leave it with `ERR_FS_OUTSIDE_ROOT`.
  The checks help prevent accidental access outside a trusted directory.
  Memory contexts can select an initial directory with `root`.
- `write()` and `writeJsonLines()` support `atomic: true` with `flag: 'wx'`
  on both interfaces. This publishes a complete file under a new name.
  Exclusive publication requires hard links and preserves concurrent creations.
- Both interfaces now provide `append()`, `touch()`, `size()`, `sameFile()`,
  `readRange()`, `readBufferIfExists()` and `opendir()`.
- `isSymlink()`, `lstatIfExists()`, `lutimes()` and `lchown()` inspect or
  change the entry itself, including dangling symbolic links.
- `readJsonLines()`, `writeJsonLines()` and `appendJsonLines()` process UTF-8
  JSON records incrementally on both interfaces. Readers support typed
  decoders, byte limits and line numbers in diagnostics.
- Async `tail()` and `tailJsonLines()` read recent lines from the end of a
  regular file. With `follow: true` they wait for complete lines and follow
  the path across truncation and rotation. Both accept `TailOptions`.
- Optional `durable: true` on `write()`, `writeJson()`, `writeJsonLines()`,
  `append()`, `appendJsonLines()`, `update()` and `updateJson()` syncs
  the file on disk and its containing directories on POSIX. Both
  interfaces reject this option on memory volumes with `ENOTSUP`.
- `copyTo()` and `copyInto()` support `atomic` and `durable` independently
  for regular files on both interfaces. Atomic copies publish by hard link
  for exclusive creation or by rename with `overwrite: true`.
- The exported `WriteFinalizationError` reports the failed `phase` and
  whether the data was already `published` when a flush, close or cleanup
  failed. Check `published` before retrying an append.
- `withLock()` coordinates callbacks on the same resource name across
  cooperating disk processes or contexts on a single memory volume.
  `LockOptions` controls retries and cancellation. `sync.withLock()`
  accepts `SyncLockOptions` and makes one attempt.
- Async `watchChanges()` yields batches of `SnapshotChange` entries relative
  to the working directory. `ChangeWatcher.ready()` waits for the baseline.
  `WatchChangesOptions` supports coalescing, periodic scans, exclusions,
  recursive observation, content hashing and cancellation.
- Both interfaces provide `directorySize()` for logical byte totals and
  `findDuplicates()` for byte-verified `DuplicateGroup` results. Both scans
  skip symbolic links and count hard links once. `FindDuplicatesOptions`
  adds an inclusive minimum size to `ScanOptions`.
- `planDeduplication()` on both interfaces previews hard-link replacements
  for compatible duplicates. The required `strategy: 'hardlink'` opts into
  shared contents and metadata. `apply()` rechecks the files and reports
  completed replacements, including on partial failure.

### Changed

- Disk contexts now load without initializing `memfs`. The first call to
  `createMemoryFs()` loads the dependency synchronously.
- Starting a restricted recursive watcher skips individual checks of regular
  files and scans each linked directory once per subscription.

### Fixed

- Streaming writes and appends, including JSON Lines, close the input
  `Readable` when a restricted context rejects the destination path.
- Restricted `glob()` searches no longer skip the entire tree when an
  exclusion matches the name of the working directory.
- `WriteFinalizationError` identifies a failed temporary file cleanup after
  exclusive publication. A late abort of a consumed `Readable` no longer
  hides the outcome of publication.
- On memory volumes, exclusive atomic writes and copies now report the
  correct link count after cleanup. This keeps eligible files visible to
  `planDeduplication()`.
- Async `truncate(path)` now empties files on memory volumes when the length
  is omitted, matching the disk and synchronous interfaces.

## [4.3.1] - 2026-12-22

The minimum Node.js version remains 24.8.0. Existing `createFs()` and
`createTempFs()` calls still use disk storage. If you implement or mock
`FileSystem` or `FileSystemSync`, add the required `batch()` method.
The package now installs `memfs` as a runtime dependency.

### Added

- `createMemoryFs(initial?)` creates an isolated in-memory `FileSystem`
  backed by `memfs`. The new `MemoryFiles` type accepts text, bytes and
  empty directories. Derived contexts and the synchronous API share one
  volume. Native `open()` rejects with `ENOTSUP` in memory.
- `copyInto()`, `planChanges()` and `syncTo()` raise `EXDEV` when the two
  contexts use different memory volumes or one uses disk and the other
  uses memory.
- `batch(build, options?)` and `sync.batch(build, options?)` record related
  operations in a callback and return a one-use preview. Later steps see
  earlier changes. `apply()` rejects stale plans with `ERR_FS_STALE_PLAN`.
  If a step fails after earlier steps completed, `ERR_FS_BATCH_INCOMPLETE`
  reports `applied`, `failed` and `cause`. Completed changes remain in place.
- The package exports `Batch`, `BatchOptions`, `BatchChange`, `BatchPlan`,
  `BatchPlanSync` and `BatchResult` as TypeScript types.

## [4.3.0] - 2026-12-21

The minimum Node.js version remains 24.8.0. If you implement or mock
`FileSystem` or `FileSystemSync`, add the methods below to both interfaces
except `open()`, `createWriteStream()` and `watch()`, which are async-only.
The existing `rename()` and `sync.write()` contracts are unchanged.

### Added

- Async `write()` supports `ifChanged: true` for streaming sources with
  `atomic: true`. It compares the staged bytes in blocks and preserves
  identical destinations without consuming the source twice.
- `FileSystem.open()` returns a native Node.js `FileHandle` for a path
  resolved against the calling context.
- `FileSystem.createWriteStream()` returns a native Node.js `WriteStream`
  for direct output and pipelines. It checks cancellation before opening
  the destination.
- `tempFile()` creates an exclusive temporary file in the current context.
  Use `await using` or the synchronous `using` form to close and remove it
  on block exit. The package exports `TemporaryFile`, `TemporaryFileSync`
  and `WriteStreamOptions`.
- `move()` stages a copy beside the destination when a native rename
  fails with `EXDEV`. It reports incomplete source cleanup separately.
- `link()`, `truncate()`, `utimes()` and `statfs()` expose hard links, file
  length, access and modification times, and filesystem capacity.
- `findUp()` locates the nearest named entry through an optional ancestor.
- `snapshot()` and `diff()` compare directory trees by metadata or content.
  `manifest()` produces a versioned SHA-256 listing and `verify()` reports
  missing, unexpected and modified paths.
- `planChanges()` previews a one-way directory sync. `syncTo()` applies
  changes directly. Pruning is opt-in and preserves excluded entries.
- Async `watch()` reports context-relative changes and requests a rescan
  for unidentifiable events or a queue overflow.
- `checkPortability()` reports sibling case collisions and filenames that
  can cause problems on Windows.

## [4.2.0] - 2026-12-20

The minimum Node.js version remains 24.8.0. If you maintain a mock or
custom implementation of `FileSystem`, add `createReadStream()` and accept
`WriteData` in `write()`. The `FileSystemSync` interface is unchanged.

### Added

- Added `FileSystem.createReadStream()` and the `ReadStreamOptions` type.
  The method returns a Node.js `ReadStream` immediately and supports byte
  ranges, text decoding, a buffer threshold and cancellation.
- Async `write()` now accepts iterables, async iterables and Node.js
  `Readable` streams of strings or byte arrays. Streaming writes support
  `parents`, `atomic` and `signal`. Cancellation destroys a `Readable` even
  before the first read. Streaming writes reject `ifChanged: true` before
  consuming the source. The package exports `WriteChunk` and `WriteData`
  as TypeScript types. `sync.write()` still accepts a single chunk.

### Fixed

- `writeJson()` and `sync.writeJson()` now ignore `encoding` and `flag` from
  shared options, so they always replace the contents with UTF-8 JSON.
- `copyTo()` and `copyInto()` check nested filters before replacing a target
  even when a shared options object includes `recursive: false`. This applies
  to both interfaces.

## [4.1.0] - 2026-12-20

The minimum Node.js version remains 24.8.0. If you implement `FileSystem`
or `FileSystemSync` in your own code or tests, add the new methods below.
Only `FileSystem` includes `openBlob()`.

### Added

- Added `readLines()` and `sync.readLines()` to read text one line at a time.
  Both support LF, CRLF, custom encodings and cancellation. Leaving the
  loop early closes the file.
- Added `update()` and `updateJson()` with synchronous counterparts to
  transform existing text and JSON files. Async updates to the same resolved
  path run in call order. A synchronous or nested update of a busy path
  raises `ERR_FS_UPDATE_BUSY`.
- Added `hash()` and `equals()` with synchronous counterparts. Both process
  files in blocks and accept an `AbortSignal`. Hashing defaults to SHA-256
  in hex. Equality compares the actual file bytes.
- Added async `openBlob()` for opening a file-backed `Blob` with an optional
  MIME type. An `AbortSignal` can cancel opening the file.

### Fixed

- Synchronous JSON reads and file updates now throw `TypeError` without
  triggering an unhandled rejection when a callback returns a rejected
  promise from another JavaScript context.

## [4.0.0] - 2026-12-18

Version 4.0 requires Node.js 24.8.0 or later. Replace the default class
export and the `pfs` singleton with `createFs()`. See
[Migrating from 3.x to 4.0](https://github.com/Woodger-Inc/pwd-fs/blob/main/docs/migration-3-to-4.md)
for API replacements and changes to file permissions and recursive operations.

### Added

- Added `createFs()`, immutable directory contexts, `at()` and a matching
  synchronous interface under `fs.sync`.
- Added `exists`, `access`, `lstat`, `readBuffer`, `copyInto` and `copyTo`.
- Added file URL support in `createFs` and lazy `walk` with a subtree filter,
  context-relative `path`, `absolutePath` and `type` on each `WalkEntry`.
- Added `glob` and `sync.glob` with entry type filtering, exclusions and cancellation.
- Added `exclude` patterns to `walk`, `copyInto` and `copyTo`.
- Added `createTempFs`, `tempDir` and `sync.tempDir` for automatic cleanup with
  `await using` and `using`.
- Added `readIfExists`, `readJsonIfExists`, `statIfExists`, `isFile` and `isDirectory`.
- Added JSON readers with optional typed decoders and a UTF-8 JSON writer.
- Added optional atomic writes, `ifChanged` and `WriteResult` for `write` and
  `writeJson`. Both writers and `copyTo` accept `parents` for missing directories.
- Added concurrency limits and cancellation to recursive operations.
  Asynchronous traversal waits for active branches to settle on failure.

### Changed

- Changed `npm test` to report compiled tests without source files and stop
  without deleting them.
- Replaced `read(path, { encoding: null })` with `readBuffer(path)` for binary data.
- Changed `stat` to follow symbolic links. Copy preserves links by default.
  Overlapping copy paths now raise `ERR_FS_PATH_OVERLAP`.
- Made recursive ownership and permission changes opt-in. They skip links
  by default during traversal.
- Required `recursive: true` to remove non-empty directories. Added `force`
  for missing entries and protected working directories, their ancestors and
  filesystem roots during removal and copy replacement.
- Changed `write` to return a `WriteResult` instead of `void`, preserve existing
  permissions and accept a creation `mode` subject to the process umask.
- Made `mkdir`, `copyInto` and `copyTo` respect native creation permissions by
  default. On POSIX, copies use each source entry's rwx bits as an upper
  bound, including when the caller supplies an explicit `umask`.
- Updated TypeScript to 7.1.2, Oxlint to 1.98.0, `oxlint-tsgolint` to 7.1.2000,
  and `fwa` to 2.2.1.
- Targeted ES2025 with NodeNext modules and `@types/node` 24.19.5 in the
  TypeScript build and enabled checks for isolated compilation, switch
  fallthrough, and unused locals and parameters.
- Updated repository links after the move to `Woodger-Inc/pwd-fs` and removed
  the explicit `bugs` and `homepage` fields from the npm manifest.

### Fixed

- Prevented false `ELOOP` errors when distinct directory IDs round to the
  same JavaScript number during traversal.
- Rechecked source directory permissions after copy filters run to avoid
  granting extra access when a filter replaces the source.
- Prevented recursive copies into the source tree and overwrites that would
  remove the source, including through directory links.
- Fixed synchronous replacement of dangling symbolic links.
- Made asynchronous copy filter exceptions and invalid permission or ownership
  arguments reject the returned promise. Preserved errors from other JavaScript
  contexts during normalization.
- Preserved each entry's own user and group IDs when omitted from recursive
  ownership changes.
- Made `mkdir()` reject an existing file and applied the requested mask to new
  directories created by `mkdir()`, `copyInto()` and `copyTo()` on POSIX.

### Removed

- Removed the default export, `PoweredFileSystem`, the `pfs` singleton,
  `{ sync: true }`, `test`, `copy` and the deprecated `append` method.
- Removed contributor policies from the repository.
- Excluded `docs/` from the npm package. The examples are available on GitHub
  under `docs/examples/`.

## [3.5.10] - 2026-08-13

### Changed

- Updated Oxlint from 1.77.0 to 1.78.0 and `fwa` from 2.1.2 to 2.1.4.
- Added `oxlint-tsgolint` 7.0.2001 and enabled 21 project-selected type-aware
  rules with narrow exceptions for `node:test`, the local `itUnix` wrapper,
  and the deprecated API contract test.
- Adopted the applicable native portion of the Oxlint reference baseline and
  replaced `ban-types` with focused object and function type rules.

### Fixed

- Normalized non-Error exceptions caught during asynchronous path resolution
  before passing them to Promise rejection handlers.

## [3.5.9] - 2026-08-07

### Changed

- Replaced Biome with Oxlint 1.77.0 as the sole linter, using 60 explicit
  lint rules without type-aware linting.
- Made npm the only supported package manager and committed `package-lock.json`
  for reproducible development and CI installs.
- Updated `@types/node` from 20.19.25 to 20.19.43 within the Node.js 20 release
  line and updated `fwa` from 2.1.0 to 2.1.2.

### Removed

- Removed the Biome dependency and configuration.
- Removed the Yarn Classic lockfile and active Yarn workflow documentation.

## [3.5.8] - 2026-07-30

### Added

- Added consumer guides for setup, file workflows, synchronous execution, and
  error handling.
- Added a root package `exports` map and a `prepare` build lifecycle.
- Added this changelog for curated release history.

### Changed

- Replaced ESLint and its supporting packages with Biome 2.5.6.
- Updated the development compiler from TypeScript 6 to TypeScript 7.0.2 and
  the test runner dependency to `fwa` 2.1.
- Committed `yarn.lock` for reproducible development and CI installs while
  keeping it out of the npm package.
- Published `docs/guides/` with the npm package while keeping contributor
  policies, source files, tests, local configuration, and lockfiles excluded.
- Completed npm metadata for documentation, CommonJS module type, issue
  reporting, homepage, and repository links.
- Simplified the TypeScript 7 compiler configuration around its defaults and
  enabled stricter index-signature access and no-emit-on-error checks.

### Fixed

- Made `readdir(..., { encoding: null })` return `Buffer[]` in asynchronous and
  synchronous modes as documented.

### Removed

- Removed the ESLint configuration and the `eslint`, `@eslint/js`,
  `typescript-eslint`, and `globals` development dependencies.

## [3.5.7] - 2026-07-16

### Changed

- Updated `fwa` to 2.0.5.
- Aligned the filesystem test suite with the project testing policy.

## [3.5.6] - 2026-07-02

### Changed

- Set supported Node.js versions to `>=14.18.0` and aligned the development
  Node.js types.
- Adopted `fwa` for compiled test discovery and simplified the ESLint setup.
- Refreshed the public API documentation and added contributor policies.
- Tightened npm exclusions for tests, source maps, build helpers, source files,
  and local configuration.

## [3.5.5] - 2026-06-29

### Changed

- Stopped tracking generated `dist` output and introduced explicit npm
  publication exclusions.
- Simplified package metadata and prepared the project for source-driven
  development builds.

## [3.5.4] - 2026-05-10

### Changed

- Pinned the ESLint stack to exact Node.js 18-compatible versions.

## [3.5.3] - 2026-05-10

### Changed

- Selected a Node.js 18-compatible `typescript-eslint` release line.

## [3.5.2] - 2026-05-10

### Fixed

- Restored Node.js 18 CI compatibility by moving the ESLint toolchain from
  version 10 to version 9.

## [3.5.1] - 2026-05-10

### Added

- Added the Yarn Classic lockfile for reproducible dependency resolution.

## [3.5.0] - 2026-05-10

### Added

- Added the public `resolve()` method for resolving paths against an instance
  working directory.

### Changed

- Raised the supported Node.js version to 18 and moved the development
  compiler to TypeScript 6.
- Reworked public overloads so synchronous and asynchronous return values, as
  well as string and buffer results, are inferred more precisely.
- Clarified that absolute paths are preserved and `pwd` is not a security
  sandbox.

### Fixed

- Made synchronous access checks honor the requested access flag.
- Corrected umask application and post-write file permissions.
- Hardened copy, recursive removal, ownership changes, and callback completion
  for existing targets, symbolic links, and error paths.

## [3.4.0] - 2026-03-25

### Added

- Added `emptyDir()`, `readlink()`, and `realpath()` in asynchronous and
  synchronous forms.
- Added `overwrite` and `filter` options to `copy()`.

### Changed

- Expanded the API reference and table of contents for the new operations.

## [3.3.5] - 2026-03-25

### Fixed

- Reverted an unverified Windows CI workaround.

## [3.3.4] - 2026-03-25

### Fixed

- Corrected Windows CI execution on Node.js 18.
- Removed npm cache handling that was not needed by the GitHub Actions
  workflow.

## [3.3.3] - 2026-03-25

### Changed

- Split `PoweredFileSystem` operations into focused modules without changing
  the public method surface.
- Migrated tests to the built-in `node:test` runner and colocated them with
  source modules.
- Added cross-platform GitHub Actions coverage and refreshed the public API
  documentation.

## [3.3.1] - 2026-03-25

### Added

- Added an ESLint-based TypeScript lint configuration.

### Fixed

- Made synchronous `test()` calls respect access modes.
- Corrected file and directory mode calculation from umasks.
- Made recursive removal unlink symbolic links instead of following them.
- Simplified recursive directory creation and ensured written files receive
  their requested mode.

## [3.3.0] - 2025-09-18

### Changed

- Reworked TypeScript interfaces and generic return types for synchronous and
  asynchronous calls.
- Updated the TypeScript, Node.js type, test, and development toolchain.

## [3.2.4] - 2024-09-11

### Changed

- Added an explicit development dependency on the Node.js type definitions.

## [3.2.3] - 2024-06-09

### Added

- Documented the exported `bitmask()` permission helper.

## [3.2.2] - 2024-06-09

### Fixed

- Corrected the `read()` implementation signature to match its TypeScript
  overloads.

## [3.2.1] - 2024-06-05

### Changed

- Moved compiled package output from `lib` to `dist`.
- Removed compiled test files from the distributable build directory.

## [3.2.0] - 2024-06-05

### Added

- Added a standalone exported `bitmask()` module.

### Changed

- Changed `chown()` from positional `uid` and `gid` arguments to values in the
  options object.
- Replaced the custom recursive removal path with Node.js `fs.rm()` behavior.

## [3.1.4] - 2024-06-02

### Added

- Added the shared `pfs` instance and named exports from the package root.

### Changed

- Returned package output to CommonJS using `tsc`.
- Replaced Jest with Mocha for the test suite.

## [3.1.3] - 2024-05-21

### Changed

- Raised the supported Node.js version to 13.2.
- Reorganized the implementation around a separate
  `PoweredFileSystem` class module.
- Switched package output to ES modules built with Rollup.

### Removed

- Removed the per-operation `resolve` option; filesystem methods resolve paths
  through the instance working directory.

## [2.4.2] - 2022-11-16

### Fixed

- Corrected the deprecated `append()` marker for npm README rendering.

## [2.4.1] - 2022-11-16

### Deprecated

- Deprecated `append()` in favor of `write()` with `{ flag: 'a' }`.

### Changed

- Updated the development configuration from Node.js 12 to Node.js 16.

## [2.3.0] - 2022-11-14

### Changed

- Updated the TypeScript, Node.js type, test, and development dependencies.

## [2.2.0] - 2021-03-24

### Added

- Exported the public `Mode`, `Flag`, and `Constants` TypeScript types.

### Deprecated

- Began warning at runtime that `append()` would be removed in favor of
  `write()` with `{ flag: 'a' }`.

## [2.1.11] - 2021-03-02

### Added

- Added the npm version badge to the README.

## [2.1.10] - 2021-02-25

### Fixed

- Split string and buffer encoding overloads for `read()`, `write()`, and
  `append()`.

## [2.1.9] - 2021-02-18

### Fixed

- Corrected npm publication configuration and included the compiled `lib`
  output.

## [2.1.7] - 2021-02-18

### Changed

- Adjusted npm publication settings for the compiled library.
- Disabled npm lockfile generation for the Yarn-based development workflow.

## [2.1.5] - 2021-02-18

### Added

- Added CommonJS module export compatibility to the TypeScript output.

### Changed

- Exposed filesystem access constants on `PoweredFileSystem` instances.

## [2.1.4] - 2021-02-16

### Added

- Added the package `types` entry and included generated declarations in the
  npm package.

## [2.1.3] - 2021-02-15

### Changed

- Migrated the test suite from JavaScript to TypeScript.
- Added explicit overloads for synchronous and asynchronous methods.
- Moved compiled application and test output to `lib`.

## [2.1.1] - 2021-02-10

### Changed

- Added TypeScript compilation to CI.
- Enabled stricter TypeScript checks for implicit `this` and function types.
- Switched Travis dependency installation from npm to Yarn.

## [2.0.1] - 2021-02-09

### Changed

- Enabled stricter TypeScript checks for implicit `any` and generator types.
- Excluded `yarn.lock` from the npm package.

## [2.0.0] - 2021-02-09

### Changed

- Migrated the implementation from JavaScript to TypeScript.
- Added generated JavaScript, declarations, and source maps to the build
  output.

### Removed

- Removed the runtime `type-enforcement` dependency in favor of compile-time
  types.

## [1.3.0] - 2021-02-07

### Changed

- Restored runtime encoding validation for `read()`, `write()`, `append()`, and
  `readdir()`.

## [1.2.14] - 2020-11-29

### Fixed

- Allowed non-string encoding values such as `null` to reach Node.js file
  operations instead of failing runtime type validation.

## [1.2.13] - 2020-06-05

### Changed

- Updated test assertions and development dependencies.

## [1.2.12] - 2019-06-21

### Added

- Added synchronous execution for filesystem methods through the `sync`
  option.

### Fixed

- Corrected the public declaration of the synchronous option.

## [1.1.11] - 2019-06-09

### Added

- Added constructor argument validation.

### Changed

- Expanded test coverage for the public filesystem operations.

## [1.1.10] - 2019-06-07

### Changed

- Moved internal implementation modules from `lib` to `src`.
- Updated Travis CI configuration and corrected documentation links.

## [1.0.9] - 2019-04-22

### Changed

- Excluded local coverage output from the npm package.

## [1.0.8] - 2019-04-22

### Fixed

- Improved `mkdir()` handling for the current working directory and paths
  beneath it.

## [1.0.7] - 2019-04-18

### Changed

- Reduced `mkdir()` latency by simplifying directory traversal.
- Added explicit npm package exclusions.

## [1.0.6] - 2019-02-24

### Changed

- Refreshed runtime validation and test dependencies.
- Improved method-specific validation errors and test support.

## [1.0.4] - 2018-10-24

### Changed

- Improved `mkdir()` performance by approximately seven percent.

## [1.0.3] - 2018-10-08

### Fixed

- Corrected the test suite and refreshed license and README content.

## [1.0.2] - 2018-10-05

### Changed

- Simplified the Windows CI platform matrix.

## [1.0.1] - 2018-10-05

### Added

- Added Windows CI coverage.
- Added the Node.js `>=8.12.0` engine requirement.

### Changed

- Updated installation, platform, and permission documentation.

## [1.0.0] - 2018-10-03

### Added

- Initial release of the working-directory-aware filesystem wrapper.
- Added promise-based file operations and recursive helpers for permissions,
  copying, removal, and directory creation.

[Unreleased]: https://github.com/Woodger-Inc/pwd-fs/compare/v4.3.3...HEAD
[4.3.3]: https://github.com/Woodger-Inc/pwd-fs/compare/v4.3.2...v4.3.3
[4.3.2]: https://github.com/Woodger-Inc/pwd-fs/compare/v4.3.1...v4.3.2
[4.3.1]: https://github.com/Woodger-Inc/pwd-fs/compare/v4.3.0...v4.3.1
[4.3.0]: https://github.com/Woodger-Inc/pwd-fs/compare/v4.2.0...v4.3.0
[4.2.0]: https://github.com/Woodger-Inc/pwd-fs/compare/v4.1.0...v4.2.0
[4.1.0]: https://github.com/Woodger-Inc/pwd-fs/compare/v4.0.0...v4.1.0
[4.0.0]: https://github.com/Woodger-Inc/pwd-fs/compare/v3.5.10...v4.0.0
[3.5.10]: https://github.com/Woodger-Inc/pwd-fs/compare/v3.5.9...v3.5.10
[3.5.9]: https://github.com/Woodger-Inc/pwd-fs/compare/v3.5.8...v3.5.9
[3.5.8]: https://github.com/Woodger-Inc/pwd-fs/compare/v3.5.7...v3.5.8
[3.5.7]: https://github.com/Woodger-Inc/pwd-fs/compare/v3.5.6...v3.5.7
[3.5.6]: https://github.com/Woodger-Inc/pwd-fs/compare/v3.5.5...v3.5.6
[3.5.5]: https://github.com/Woodger-Inc/pwd-fs/compare/v3.5.4...v3.5.5
[3.5.4]: https://github.com/Woodger-Inc/pwd-fs/compare/v3.5.3...v3.5.4
[3.5.3]: https://github.com/Woodger-Inc/pwd-fs/compare/v3.5.2...v3.5.3
[3.5.2]: https://github.com/Woodger-Inc/pwd-fs/compare/v3.5.1...v3.5.2
[3.5.1]: https://github.com/Woodger-Inc/pwd-fs/compare/v3.5.0...v3.5.1
[3.5.0]: https://github.com/Woodger-Inc/pwd-fs/compare/v3.4.0...v3.5.0
[3.4.0]: https://github.com/Woodger-Inc/pwd-fs/compare/v3.3.5...v3.4.0
[3.3.5]: https://github.com/Woodger-Inc/pwd-fs/compare/v3.3.4...v3.3.5
[3.3.4]: https://github.com/Woodger-Inc/pwd-fs/compare/v3.3.3...v3.3.4
[3.3.3]: https://github.com/Woodger-Inc/pwd-fs/compare/v3.3.1...v3.3.3
[3.3.1]: https://github.com/Woodger-Inc/pwd-fs/compare/v3.3.0...v3.3.1
[3.3.0]: https://github.com/Woodger-Inc/pwd-fs/compare/v3.2.4...v3.3.0
[3.2.4]: https://github.com/Woodger-Inc/pwd-fs/compare/v3.2.3...v3.2.4
[3.2.3]: https://github.com/Woodger-Inc/pwd-fs/compare/v3.2.2...v3.2.3
[3.2.2]: https://github.com/Woodger-Inc/pwd-fs/compare/v3.2.1...v3.2.2
[3.2.1]: https://github.com/Woodger-Inc/pwd-fs/compare/v3.2.0...v3.2.1
[3.2.0]: https://github.com/Woodger-Inc/pwd-fs/compare/v3.1.4...v3.2.0
[3.1.4]: https://github.com/Woodger-Inc/pwd-fs/compare/v3.1.3...v3.1.4
[3.1.3]: https://github.com/Woodger-Inc/pwd-fs/compare/v2.4.2...v3.1.3
[2.4.2]: https://github.com/Woodger-Inc/pwd-fs/compare/v2.4.1...v2.4.2
[2.4.1]: https://github.com/Woodger-Inc/pwd-fs/compare/v2.3.0...v2.4.1
[2.3.0]: https://github.com/Woodger-Inc/pwd-fs/compare/v2.2.0...v2.3.0
[2.2.0]: https://github.com/Woodger-Inc/pwd-fs/compare/v2.1.11...v2.2.0
[2.1.11]: https://github.com/Woodger-Inc/pwd-fs/compare/v2.1.10...v2.1.11
[2.1.10]: https://github.com/Woodger-Inc/pwd-fs/compare/v2.1.9...v2.1.10
[2.1.9]: https://github.com/Woodger-Inc/pwd-fs/compare/v2.1.7...v2.1.9
[2.1.7]: https://github.com/Woodger-Inc/pwd-fs/compare/v2.1.5...v2.1.7
[2.1.5]: https://github.com/Woodger-Inc/pwd-fs/compare/v2.1.4...v2.1.5
[2.1.4]: https://github.com/Woodger-Inc/pwd-fs/compare/v2.1.3...v2.1.4
[2.1.3]: https://github.com/Woodger-Inc/pwd-fs/compare/v2.1.1...v2.1.3
[2.1.1]: https://github.com/Woodger-Inc/pwd-fs/compare/v2.0.1...v2.1.1
[2.0.1]: https://github.com/Woodger-Inc/pwd-fs/compare/v2.0.0...v2.0.1
[2.0.0]: https://github.com/Woodger-Inc/pwd-fs/compare/v1.3.0...v2.0.0
[1.3.0]: https://github.com/Woodger-Inc/pwd-fs/compare/v1.2.14...v1.3.0
[1.2.14]: https://github.com/Woodger-Inc/pwd-fs/compare/v1.2.13...v1.2.14
[1.2.13]: https://github.com/Woodger-Inc/pwd-fs/compare/v1.2.12...v1.2.13
[1.2.12]: https://github.com/Woodger-Inc/pwd-fs/compare/v1.1.11...v1.2.12
[1.1.11]: https://github.com/Woodger-Inc/pwd-fs/compare/v1.1.10...v1.1.11
[1.1.10]: https://github.com/Woodger-Inc/pwd-fs/compare/v1.0.9...v1.1.10
[1.0.9]: https://github.com/Woodger-Inc/pwd-fs/compare/v1.0.8...v1.0.9
[1.0.8]: https://github.com/Woodger-Inc/pwd-fs/compare/v1.0.7...v1.0.8
[1.0.7]: https://github.com/Woodger-Inc/pwd-fs/compare/v1.0.6...v1.0.7
[1.0.6]: https://github.com/Woodger-Inc/pwd-fs/compare/v1.0.4...v1.0.6
[1.0.4]: https://github.com/Woodger-Inc/pwd-fs/compare/v1.0.3...v1.0.4
[1.0.3]: https://github.com/Woodger-Inc/pwd-fs/compare/v1.0.2...v1.0.3
[1.0.2]: https://github.com/Woodger-Inc/pwd-fs/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/Woodger-Inc/pwd-fs/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/Woodger-Inc/pwd-fs/releases/tag/v1.0.0
