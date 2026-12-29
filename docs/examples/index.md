# Examples

- [Getting Started](./getting-started.md) shows how to create a context,
  derive a working directory and resolve paths.
- [Restricted Contexts](../../readme.md#restricted-contexts) shares one
  project boundary across source and output directories.
- [Testing in Memory](../../readme.md#creatememoryfs) uses a private volume
  to test a build function that accepts a `FileSystem`.
- [File Workflows](./file-workflows.md) finds files by pattern, skips unchanged
  output, copies assets and stages a manifest in a temporary directory.
- [Directory Size](../../readme.md#directorysize) and [Duplicate Files](../../readme.md#findduplicates)
  show how copies, hard links and exclusions affect an asset directory.
- [Hard-link Deduplication](../../readme.md#plandeduplication) previews replacements,
  applies the plan in memory and shows how an append affects linked names.
- [Stream Pipelines](../../readme.md#stream-pipelines) connects `createReadStream()`
  to gzip and writes the compressed file atomically.
- [Durable Writes](../../readme.md#durable-writes) saves a configuration
  and detects failures after publication.
- [Durable Appends](../../readme.md#appendjsonlines) records a batch of events.
- [Atomic and Durable Copies](../../readme.md#atomic-and-durable-copies)
  publishes a build output while keeping the previous file available during copying.
- [Cooperative Locks](../../readme.md#withlock) increments a shared counter
  without losing concurrent updates.
- [JSON Lines](../../readme.md#json-lines) records events, appends more
  and validates each value during replay.
- [Follow a log](../../readme.md#tail) or [decode new events](../../readme.md#tailjsonlines)
  as complete lines arrive, including after file rotation.
- [Directory Snapshots](../../readme.md#snapshot) and [Verification](../../readme.md#verify)
  compare build outputs and detect unexpected files.
- [Preview and Apply](../../readme.md#planchanges) synchronizes two contexts
  and skips unchanged output on the next run.
- [Batch Operations](../../readme.md#batch) previews a build and a backup
  together before publishing either one.
- [Watch](../../readme.md#watch) observes a directory and closes the subscription.
- [Watch Changes](../../readme.md#watchchanges) waits for an initial snapshot
  and processes a batch of directory changes.
- [Sync Mode and Errors](./sync-mode-and-errors.md) covers synchronous I/O,
  missing paths and cancellation.

See the [API reference](../../readme.md#api-reference) for usage and options.
The TypeScript signatures are in [`FileSystem`](../../src/types/file-system.ts)
and [`FileSystemSync`](../../src/types/file-system-sync.ts). Import all
[public types](../../src/types.ts) directly from `pwd-fs`.
