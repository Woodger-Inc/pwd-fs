# Snapshots and Synchronization

[API reference](./index.md) · [Examples](https://woodger.org/pwd-fs/examples)

Use a directory context as the root for snapshots and synchronization. They record
links themselves and require real directories at the roots. A source
and destination must be separate trees. By default, the directory
argument for a scan is `'.'`.

```text
    Source tree          Destination tree
         |                       |
         v                       v
     snapshot()              snapshot()
         |                       |
         +-----------+-----------+
                     |
                     v
                   diff()
                     |
          +----------+----------+
          |                     |
          v                     v
     planChanges()           syncTo()
     Inspect changes     Apply immediately
          |
          v
      plan.apply()
    Recheck and apply
```

`ScanOptions` accepts `exclude` patterns relative to the selected root
and the [traversal controls](./search.md#concurrency-and-cancellation) `signal` and
`concurrency`. Scans keep one record per selected entry in memory and
read file contents in blocks when hashing. A scan observes entries over
time. Concurrent changes can affect the result.

## `snapshot`

`snapshot(path?: string, options?: SnapshotOptions)`
→ `Promise<DirectorySnapshot>` or `DirectorySnapshot` with `sync`

Returns a frozen listing with the absolute `root` and sorted `entries`.
Each `SnapshotEntry` has a native `path` relative to the selected root
and a `type`. Directories and special entries are listed by name and
type. Links include their stored `target`. Files include `size` in bytes
and `mtimeMs`. Set `hash: true` in addition to `ScanOptions` to record
each file's SHA-256 digest in `hash`.

## `diff`

`diff(before: DirectorySnapshot, after: DirectorySnapshot)`
→ `readonly SnapshotChange[]` immediately on both interfaces

Compares previously captured entries by relative path, even if the
original directories no longer exist. Each change has a `path` and a
`type` of `'added'`, `'removed'`, `'modified'` or `'typeChanged'`.
Two hashed file entries compare by size and digest. Otherwise the
comparison uses size and modification time, which can miss edits.
Links compare by target text. Directory timestamps and permissions
are outside the comparison.

```ts
import { createTempFs } from 'pwd-fs';

async function changes() {
  await using files = await createTempFs();
  const before = await files.snapshot('.', { hash: true });
  await files.write('index.txt', 'hello');
  const after = await files.snapshot('.', { hash: true });
  console.log(files.diff(before, after)); // [{ path: 'index.txt', type: 'added' }]
}

changes().catch(console.error);
```

## `manifest`

`manifest(path?: string, options?: ScanOptions)`
→ `Promise<Manifest>` or `Manifest` with `sync`

Builds a JSON-compatible listing with `version: 1`, `algorithm: 'sha256'`
and sorted `entries`. Paths use `/` on every platform. Each file includes
its byte size and SHA-256 digest. Empty directories and symbolic link
targets are included. Timestamps and the absolute root are omitted, so
identical trees can produce identical JSON. Special entries raise `ENOTSUP`.

## `verify`

`verify(expected: unknown, path?: string, options?: ScanOptions)`
→ `Promise<VerificationResult>` or `VerificationResult` with `sync`

Validates a manifest and compares it with a fresh scan. Pass the same
exclusions used during generation. A mismatch returns `valid: false`
with sorted `missing`, `unexpected` and `modified` path arrays. Type changes
count as modifications. Invalid manifests, duplicate paths and unsupported
versions raise `TypeError`. Filesystem errors propagate.

```ts
import { createTempFs } from 'pwd-fs';

async function verifyBuild() {
  await using files = await createTempFs();
  await files.write('dist/app.js', 'run()', { parents: true });
  await files.writeJson('build.json', await files.manifest('dist'));
  await files.write('dist/app.js', 'changed()');
  const report = await files.verify(await files.readJson('build.json'), 'dist');
  console.log(report.modified); // ['app.js']
}

verifyBuild().catch(console.error);
```

Keep the manifest outside the scanned tree or exclude it. Verification
reads the selected directory independently of the supplied paths. Use
a trusted reference manifest to check the contents of an artifact.

## `planChanges`

`planChanges(destination: Directory, options?: SyncOptions)`
→ `Promise<SyncPlan>` or `SyncPlanSync` with `sync`

Compares `pwd` to a destination path or context without writing to either.
Pass a sibling context or an absolute path. A relative destination resolves
against the source `pwd`. Overlap, including through parent links, raises
`ERR_FS_PATH_OVERLAP`.

The preview exposes a frozen `changes` array in application order. Each
`SyncChange` contains `type` (`'create'`, `'update'` or `'remove'`), `path`
relative to the destination and `entryType`. Creating a missing destination
uses `path: '.'`. Call `await plan.apply()` or `plan.apply()` on a synchronous
plan. Applying a plan rechecks both trees and consumes the plan once.
A changed listing or a second attempt raises `ERR_FS_STALE_PLAN`.

```ts
import { createTempFs } from 'pwd-fs';

async function publish() {
  await using files = await createTempFs();
  const src = files.at('src');
  const dest = files.at('dist');
  await src.mkdir();
  await src.write('app.js', 'run()');
  const plan = await src.planChanges(dest, { exclude: ['**/*.tmp'] });
  console.log(plan.changes.map(change => change.path)); // ['.', 'app.js']
  await plan.apply();
  console.log((await src.syncTo(dest)).applied.length); // 0
}

publish().catch(console.error);
```

## `syncTo`

`syncTo(destination: Directory, options?: SyncOptions)`
→ `Promise<SyncResult>` or `SyncResult` with `sync`

Plans and applies immediately. Both this call and `plan.apply()` return
`{ applied }` with completed changes. Comparison uses hashes and link
text. Unchanged entries keep their timestamps and file identities.

| `SyncOptions` | Behavior |
| --- | --- |
| `prune?: boolean` | Defaults to `false`. Set to `true` to remove destination-only entries and allow changes of entry type. |
| `exclude?: readonly string[]` | Skip matches on both sides. Pruning preserves excluded entries and their ancestors. |
| `signal?: AbortSignal` | Request cancellation between operations. |
| `concurrency?: number` | Limit scanning work. Changes are applied serially. |

A type conflict without pruning, or a replacement that would remove an
excluded descendant, raises `ERR_FS_SYNC_CONFLICT`. A type change appears
as removal followed by creation. Files are staged and checked before
publication. Pruning removes children before parents without recursive
deletion. Synchronization copies data and link text. It does not mirror
ownership, timestamps or permission changes.

Coordinate concurrent writers. There is no tree-wide lock or rollback.
If a step fails after changes were made, `ERR_FS_SYNC_INCOMPLETE` includes
`applied` and the original `cause`. Inspect them and create a fresh plan
to resume.

## `batch`

`batch(build: (b: Batch) => void | PromiseLike<void>, options?: BatchOptions)`
→ `Promise<BatchPlan>`

`sync.batch(build: (b: Batch) => void, options?: BatchOptions)` → `BatchPlanSync`

Use a batch to review a sequence of changes before publishing them.
The callback runs once. Each call on `b` records an operation and returns
immediately. The preview evaluates the calls in order, so a copy can use
a file created by an earlier write. The original context still sees the
current files until you call `apply()`.

```ts
import { createMemoryFs } from 'pwd-fs';

async function publish() {
  const files = createMemoryFs();
  const plan = await files.batch(b => {
    b.mkdir('dist');
    b.write('dist/app.js', 'export const version = 1;');
    b.copyTo('dist/app.js', 'backup/app.js', { parents: true });
    b.writeJson('dist/build.json', { version: 1 });
  });

  console.table(plan.changes);
  console.log(await files.exists('dist')); // false
  const result = await plan.apply();
  console.log(result.applied.length); // 4
  console.log(await files.equals('dist/app.js', 'backup/app.js')); // true
}

publish().catch(console.error);
```

```text
          batch(build)
               |
               v
       Record calls once
               |
               v
      Read affected paths
               |
               v
    Preview in callback order
    Each step sees earlier steps
               |
               v
         plan.changes  --------> Stop here to leave files unchanged
               |
          plan.apply()
               |
               v
        Recheck inputs --------> Stale plan, no writes
               |
               v
       Apply one step  <----+
               |           |
               +-----------+ More steps
               |
               v
         result.applied
```

The recorder supports these operations on disk and in memory.

| Call | Options and behavior |
| --- | --- |
| `b.mkdir(path?, options?)` | Creates missing parents. Accepts `umask`. The path defaults to `'.'`. |
| `b.write(path, data, options?)` | Captures a string or a copy of a `Uint8Array`. Accepts `encoding`, `mode`, `parents` and `ifChanged`. |
| `b.writeJson(path, value, options?)` | Serializes once as UTF-8. Accepts `spaces`, `mode`, `parents` and `ifChanged`. |
| `b.copyTo(source, destination, options?)` | Copies to an exact path. Accepts `parents`, `overwrite` and `umask`. |
| `b.copyInto(source, directory, options?)` | Preserves the basename. Accepts `overwrite` and `umask`. The directory may be a context on the same volume. |
| `b.move(source, destination, options?)` | Moves to an exact path. Accepts `parents` and `overwrite`. |
| `b.remove(path, options?)` | Accepts `recursive` and `force`. Both default to `false`. |
| `b.emptyDir(path)` | Removes the contents and keeps the directory. The usual [path protections](./directories.md#remove) apply. |

Writes use [atomic replacement](./write.md#atomic-writes). For one-shot sources
use [streaming writes](./write.md#streaming-writes) outside the batch. Copies preserve
links. A link can be copied, moved or removed as an entry. Traversing a
link in a parent directory below the context raises `ENOTSUP`. As with the
individual methods, `parents`, `ifChanged` and `overwrite` default to `false`.

An async callback can await other work before recording more calls.
`sync.batch()` requires a synchronous callback. The recorder expires when
the callback finishes. Only calls on the recorder participate in the plan.
Direct calls to `files` inside the callback take effect immediately.

**Preview.** The frozen `changes` array contains one `BatchChange` per effective
call. Each change has the original zero-based `index`, method name in `type`,
destination or affected `path`, and `effect` (`create`, `replace`, `remove`
or `empty`). Copies and moves include `source`. Paths are relative to `pwd`.
Implicit parents and recursive descendants belong to the same step.
Existing directories, already empty directories, missing entries with
`force` and identical writes with `ifChanged` produce no change.

**Application.** `await plan.apply()` returns a `BatchResult` with the
completed changes in `applied`. Use `plan.apply()` directly for a synchronous
plan. The plan rechecks affected paths, file contents and link text.
Reusing a plan or changing its inputs before application raises
`ERR_FS_STALE_PLAN`. Unrelated siblings can change independently.

**Cancellation and failures.** Pass `{ signal }` as the second argument
to `batch()` to cancel planning or application. Steps run serially without
a filesystem lock or rollback. A failure before the first completed step
propagates the original error. Later failures raise `ERR_FS_BATCH_INCOMPLETE`
with `applied`, the `failed` change and the original `cause`. A failed step
can leave partial work such as newly created parents. Inspect the actual
tree before preparing another batch.
