# Examples

- [Getting Started](./getting-started.md) shows how to create a context,
  derive a working directory and resolve paths.
- [Restricted Contexts](../reference/contexts.md#restricted-contexts) shares one
  project boundary across source and output directories.
- [Testing in Memory](../reference/contexts.md#creatememoryfs) uses a private volume
  to test a build function that accepts a `FileSystem`.
- [File Workflows](./file-workflows.md) finds files by pattern, skips unchanged
  output, copies assets and stages a manifest in a temporary directory.
- [Directory Size](../reference/metadata.md#directorysize) and [Duplicate Files](../reference/metadata.md#findduplicates)
  show how copies, hard links and exclusions affect an asset directory.
- [Hard-link Deduplication](../reference/metadata.md#plandeduplication) previews replacements,
  applies the plan in memory and shows how an append affects linked names.
- [Stream Pipelines](../reference/read.md#stream-pipelines) connects `createReadStream()`
  to gzip and writes the compressed file atomically.
- [Durable Writes](../reference/write.md#durable-writes) saves a configuration
  and detects failures after publication.
- [Durable Appends](../reference/json.md#appendjsonlines) records a batch of events.
- [Atomic and Durable Copies](../reference/directories.md#atomic-and-durable-copies)
  publishes a build output while keeping the previous file available during copying.
- [Cooperative Locks](../reference/write.md#withlock) increments a shared counter
  without losing concurrent updates.
- [JSON Lines](../reference/json.md#json-lines) records events, appends more
  and validates each value during replay.
- [Follow a log](../reference/read.md#tail) or [decode new events](../reference/json.md#tailjsonlines)
  as complete lines arrive, including after file rotation.
- [Directory Snapshots](../reference/sync.md#snapshot) and [Verification](../reference/sync.md#verify)
  compare build outputs and detect unexpected files.
- [Preview and Apply](../reference/sync.md#planchanges) synchronizes two contexts
  and skips unchanged output on the next run.
- [Batch Operations](../reference/sync.md#batch) previews a build and a backup
  together before publishing either one.
- [Watch](../reference/watch.md#watch) observes a directory and closes the subscription.
- [Watch Changes](../reference/watch.md#watchchanges) waits for an initial snapshot
  and processes a batch of directory changes.
- [Sync Mode and Errors](./sync-mode-and-errors.md) covers synchronous I/O,
  missing paths and cancellation.

See the [API reference](../reference/index.md) for usage and options.
The TypeScript signatures are in [`FileSystem`](../../src/types/file-system.ts)
and [`FileSystemSync`](../../src/types/file-system-sync.ts). Import all
[public types](../../src/types.ts) directly from `pwd-fs`.
