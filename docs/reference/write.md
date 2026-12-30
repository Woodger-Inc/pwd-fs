# Writing and Updating

[API reference](./index.md) · [Examples](https://woodger.org/pwd-fs/examples)

## `write`

`write(path: string, data: WriteData, options?: WriteOptions)`
→ `Promise<WriteResult>`

`sync.write(path: string, data: WriteChunk, options?: WriteOptions)`
→ `WriteResult`

Creates a file or replaces its contents. The parent directory must exist
unless `parents` is enabled. An ordinary write through a
symbolic link addresses the link's target.

`WriteChunk` is `string | Uint8Array`, including Node.js `Buffer` values.
`WriteData` accepts a single chunk, an `Iterable<WriteChunk>` or an
`AsyncIterable<WriteChunk>`. See [streaming writes](#streaming-writes).

| `WriteOptions` | Type | Default | Meaning |
| --- | --- | --- | --- |
| `encoding` | `BufferEncoding` | `'utf8'` | Converts string data to bytes. Binary data is written directly. |
| `flag` | `string` | `'w'` | Replace contents with `'w'`, append with `'a'` or create exclusively with `'wx'`. |
| `mode` | `number` | `0o666` | Creation permissions subject to the process umask. Existing rwx permissions are preserved. |
| `parents` | `boolean` | `false` | Create missing parent directories using the process umask. |
| `ifChanged` | `boolean` | `false` | Skip identical bytes. [Streaming inputs](#conditional-streaming-writes) require `atomic: true` for this option. |
| `atomic` | `boolean` | `false` | Publish a completed temporary file by rename or exclusive link. See [atomic writes](#atomic-writes). |
| `durable` | `boolean` | `false` | Request [file and directory synchronization](#durable-writes) where supported. |
| `signal` | `AbortSignal` | Omitted | Request cancellation. An interrupted ordinary write can leave partial data. |

`WriteResult` is `'written' | 'unchanged'`. By default, every successful
write returns `'written'`. With `ifChanged: true`, matching bytes return
`'unchanged'` and preserve the file's identity and modification time, even
with `atomic: true`. Comparison requires read access. For a single chunk,
the writer may read the whole existing file into memory. Streaming writes
compare in blocks. Concurrent writers can still change the destination.
Only `'w'` or an omitted `flag` works with `ifChanged`. Other flags raise `TypeError`.

Use `'wx'` to create a new file and fail with `EEXIST` if it already exists.
This avoids a separate existence check. To change an existing file's
permissions, use [`chmod`](./links.md#chmod).

```ts
import { createFs } from 'pwd-fs';

async function logBuild() {
  const fs = createFs('./logs');
  await fs.mkdir('.', { umask: 0o077 });
  await fs.write('build.log', 'started\n', { mode: 0o600 });
  await fs.write('build.log', 'finished\n', { flag: 'a' });
}

logBuild().catch(console.error);
```

## Streaming Writes

Pass a generator, an array of chunks or a Node.js `Readable` that yields
strings or byte arrays to `write()`. The writer consumes the source once,
in order. It encodes each string separately and writes bytes as supplied.
It adds no separators. For pre-serialized JSON Lines (JSONL), include the
newline in each record. If your source yields JavaScript values, use
[`writeJsonLines`](./json.md#writejsonlines) to serialize them and add the separators.

```ts
import { createTempFs } from 'pwd-fs';

async function* events(signal: AbortSignal): AsyncIterable<string> {
  for (const sequence of [1, 2]) {
    signal.throwIfAborted();
    yield JSON.stringify({ sequence }) + '\n';
  }
}

async function record() {
  await using files = await createTempFs();
  const file = 'recordings/events.jsonl';
  const signal = AbortSignal.timeout(30_000);

  await files.write(file, events(signal), { parents: true, signal });
  for await (const line of files.readLines(file)) console.log(line);
}

record().catch(console.error);
```

The writer waits for each chunk to finish writing before asking for the
next one. This provides backpressure without buffering the whole input.
The source can still buffer data internally. An empty source with the
default flag creates or truncates the file.

- By default, a successful streaming write returns `'written'`. To skip
  identical output, enable both `atomic` and `ifChanged`.
- An ordinary write with the default flag truncates the destination before
  reading the source. Use a separate output path when transforming a file.
- An ordinary write makes data visible as it arrives. A source error or
  cancellation can leave a partial file, including an incomplete last record.
  Use [atomic writes](#atomic-writes) to publish only a completed file.
  A continuous stream must finish before atomic replacement can occur.
- `write()`, `append()`, `writeJsonLines()` and `appendJsonLines()` take
  ownership of a Node.js `Readable` as soon as you pass it in. They handle
  stream errors and destroy the source on failure or cancellation, even if
  the destination leaves `root` or the signal was already aborted. For a custom async iterator, a
  pending `next()` can delay cancellation. Pass the same signal to the
  producer and use it to cancel any pending reads.

## Conditional Streaming Writes

Use `{ atomic: true, ifChanged: true }` with a finite stream. The writer
consumes the source once, closes the temporary file and compares its bytes
with the destination using [`equals()`](./metadata.md#equals). The comparison works
across chunk boundaries and stops at the first difference.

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

```ts
import { createTempFs } from 'pwd-fs';

async function generate() {
  await using files = await createTempFs();
  const options = { parents: true, atomic: true, ifChanged: true };
  const path = 'dist/catalog.txt';

  console.log(await files.write(path, ['one\n', 'two\n'], options)); // written
  console.log(await files.write(path, ['one\ntwo\n'], options));     // unchanged
}

generate().catch(console.error);
```

Even an unchanged write needs disk space for the full output. On a match
the destination keeps its identity and modification time. Cancellation
or failure before replacement triggers cleanup of the temporary file.
Without `atomic: true`, a streaming write with `ifChanged: true` raises
`TypeError` before creating parents, opening the destination or iterating.

## Atomic Writes

With `{ atomic: true }`, `write`, `writeJson` and `writeJsonLines` create a
temporary file in the destination directory. By default, they write and close
it, then rename it over the destination. The caller needs permission to create
and rename entries there.

- The target must be missing or a regular file. A directory, symbolic link
  or other file type raises `ERR_FS_ATOMIC_TARGET`.
- `write` and `writeJsonLines` use replacement for `'w'` or an omitted `flag`.
  They also support exclusive creation with `'wx'`. Other flags raise `TypeError`.
- Replacement preserves existing rwx bits on POSIX. The new file has a
  different identity, so other hard links still refer to the old contents.
  Ownership and extended metadata can change.
- A failure before the rename leaves the original entry in place. The
  library attempts to clean up the temporary file. To request storage
  synchronization as well, enable [`durable`](#durable-writes).

Use `'wx'` to publish only if the name is still free when the write finishes.

```ts
await files.write('exports/report.csv', rows, {
  atomic: true, flag: 'wx', parents: true
});
```

```text
   Write and close sibling
             |
             v
    Link to destination
             |
      +------+------+
      |             |
   Name free     Name taken
      |             |
  'written'       EEXIST
      |             |
      +------+------+
             v
   Remove temporary name
```

Any existing entry, including a dangling symlink, causes `EEXIST`. A conflict
detected up front leaves the source unread. The final hard link prevents
overwrites even if another writer creates the destination during streaming.
Filesystems without hard links report their native error. Exclusive creation
cannot be combined with `ifChanged`. If publication succeeds but removing
the temporary name fails, [`WriteFinalizationError`](#writefinalizationerror)
reports `published: true`. Retrying exclusive creation would encounter the
already published file.

## Durable Writes

Use `atomic: true` to control when readers see the new file. Use
`durable: true` to request a flush to storage before the call succeeds.
Both options default to `false`. You can combine them on `write()`,
`writeJson()`, `writeJsonLines()`, `update()`, `updateJson()` and
[single-file copies](./directories.md#atomic-and-durable-copies), including their
synchronous versions.

```ts
import { createFs, WriteFinalizationError } from 'pwd-fs';

const files = createFs('./state');

files.writeJson('config.json', { port: 3000 }, {
  parents: true,
  atomic: true,
  durable: true
}).catch((error: unknown) => {
  if (error instanceof WriteFinalizationError && error.published) {
    console.error('Config published, flush failed', error.path, error.cause);
  }
  else console.error(error);
  process.exitCode = 1;
});
```

For an atomic write with `durable: true`, the writer finishes the file
before changing the destination name.

```text
      Write temporary file
      Restore existing mode
               |
               v
       Sync file and close  ---- failure ---> Destination unchanged
               |
               v
     Rename or link into place
               |
               v
      Remove temporary name
       (after linking only)
               |
               v
     Sync directories (POSIX) -- failure ---> File already published
               |
               v
           'written'
```

- Direct writes sync the open destination. Readers can see changes while
  the write is in progress. [`append()`](#append) and
  [`appendJsonLines()`](./json.md#appendjsonlines) accept `durable: true` on both
  interfaces. They sync the file once after consuming the whole input.
- Linux and macOS also sync the containing directory. With `parents: true`
  the writer works up through the first pre-existing parent. Windows
  syncs the file only. Memory volumes raise `ENOTSUP`.
- An `'unchanged'` result skips synchronization of the existing file and
  its directory. A conditional stream still syncs its temporary file
  before comparing the bytes.
- A sync request can add latency. Power-loss protection depends on the
  [platform, filesystem and device](../standards.md#durable-writes).
  Check [`WriteFinalizationError.published`](#writefinalizationerror)
  before retrying an operation such as an append or a counter update.

## `append`

`append(path: string, data: WriteData, options?: AppendOptions)`
→ `Promise<WriteResult>`

`sync.append(path: string, data: WriteChunk, options?: AppendOptions)`
→ `WriteResult`

Equivalent to [`write`](#write) with `flag: 'a'`. Accepts `parents`, `mode`,
`encoding`, [`durable`](#durable-writes) and `signal`. Creates a missing
file and returns `'written'` on success. Supply your own separators.
Partial output can remain on failure and concurrent writers can
interleave chunks.

## `touch`

`touch(path: string, options?: TouchOptions)` → `Promise<void>` or `void` with `sync`

Sets access and modification times to the current time, following symbolic
links. Existing bytes and permissions stay intact. A missing path becomes
an empty file. Set `parents: true` to create missing directories or `mode`
to request creation permissions for the file.

```ts
await fs.touch('logs/build.log', { parents: true, mode: 0o600 });
await fs.append('logs/build.log', 'started\n');
```

## `update`

`update(path: string, transform: Updater<string>, options?: UpdateOptions)`
→ `Promise<WriteResult>`

`sync.update(path: string, transform: SyncUpdater<string>, options?: UpdateOptions)`
→ `WriteResult`

Reads an existing file as text and passes the entire string to `transform`.
Return the replacement string or, on the async interface, a promise for it.
A missing file raises `ENOENT` without running the callback. If the callback
fails or returns a non-string value, the operation skips the write.

`UpdateOptions` accepts `encoding` for both reading and writing (default
`'utf8'`), `atomic`, `durable`, `ifChanged` and `signal`. The [write options](#write)
and [update ordering](#update-ordering) apply. All three booleans default to `false`.

```ts
import { createTempFs } from 'pwd-fs';

async function migrateLinks() {
  await using files = await createTempFs();
  await files.write('readme.md', 'See /v3/api');
  const migrate = (text: string) => text.replaceAll('/v3/', '/v4/');
  const options = { atomic: true, ifChanged: true };

  console.log(await files.update('readme.md', migrate, options)); // written
  console.log(files.sync.update('readme.md', migrate, options));  // unchanged
}

migrateLinks().catch(console.error);
```

## Update Ordering

Async `update` and `updateJson` calls for the same resolved path run in
call order across disk contexts sharing one loaded copy of `pwd-fs`.
Each memory volume has its own queue shared by all its contexts. Each call
reads the file after the preceding call finishes, even if that call failed.
Different paths can proceed in parallel. A synchronous update or an update
started inside an update callback raises `ERR_FS_UPDATE_BUSY` if the target
path is busy.

The queue compares absolute path strings. Other spellings of the same file,
hard links, symbolic links, direct writes and other processes can bypass it.
[Atomic replacement](#atomic-writes) controls when readers see the new file.
To coordinate multiple processes, have every writer use the same
[`withLock()`](#withlock) resource around the entire read-modify-write operation.

Aborting `signal` removes a waiting call from the queue. Once a callback
starts, cancellation waits for it to settle. A cancellation before writing
leaves the file untouched. An ordinary write interrupted in progress can
leave partial data.

## `withLock`

`withLock<T>(path: string, action: () => T, options?: LockOptions)`
→ `Promise<Awaited<T>>`

`sync.withLock<T>(path: string, action: () => T, options?: SyncLockOptions)`
→ `T`

Pass the **resource path**. For `runs.json`, the method creates a sibling
directory named `runs.json.lock` and holds it until `action` settles.
The resource can be missing, and [atomic replacement](#atomic-writes)
inside the callback keeps the lock in place.

```ts
import { createTempFs } from 'pwd-fs';

async function countRuns() {
  await using files = await createTempFs();
  const file = 'runs.json';

  function increment() {
    return files.withLock(file, async () => {
      const count = await files.readJsonIfExists(file, Number) ?? 0;
      await files.writeJson(file, count + 1, { atomic: true });
      return count + 1;
    }, { timeout: 3000 });
  }

  await Promise.all([increment(), increment()]);
  console.log(await files.readJson(file)); // 2
}

countRuns().catch(console.error);
```

```text
           Writer A                         Writer B
              |                                |
    Create runs.json.lock                      |
    Add owner marker                           |
              |                      Try to create the same name
              v                                |
     Read, change, write                 Already exists
              |                                |
              v                         Wait and retry
    Remove marker and lock                     |
                                               v
                                     Acquire lock and read
                                      Writer A's changes
```

| `LockOptions` | Default | Meaning |
| --- | --- | --- |
| `parents?: boolean` | `false` | Create missing parents before acquisition. They remain after release. |
| `timeout?: number` | `5000` | Maximum wait on contention in milliseconds. A non-negative safe integer. Zero tries once. |
| `retryInterval?: number` | `50` | Milliseconds between attempts, an integer from 1 through 2147483647. |
| `signal?: AbortSignal` | Omitted | Stop waiting or cancel before the callback starts. |

The callback runs once and its result reaches the caller after release.
Await all protected work inside it. Once it starts, the timeout and
signal cannot release the lock early. Pass the signal to individual
operations if they should stop too. `sync.withLock()` tries once, accepts
only `parents` and `signal`, and rejects a promise from its callback with
`TypeError`. Reentering the same lock from a callback raises `ERR_FS_LOCK_BUSY`.

All participating processes must use the same lock name. Ordinary writes
and alternate paths can bypass it. Memory contexts coordinate only inside
one volume. Acquisition order is unspecified. Callback errors trigger
cleanup, and completed file changes remain visible.

**After a crash**, a lock directory may remain. Waiting longer never
removes someone else's lock. Stop all participants and confirm that the
directory belongs to the abandoned operation before removing it.
See [lock ownership and recovery](../standards.md#cooperative-locks).

## `truncate`

`truncate(path: string, length?: number)` → `Promise<void>` or `void` with `sync`

Sets the length of an existing file in bytes. Omitting `length` empties
the file. Shortening discards trailing bytes and extending adds zero bytes.

## `WriteFinalizationError`

Check `error instanceof WriteFinalizationError` when deciding whether a
failed call can be retried. The error carries the absolute destination
`path`, the original `cause`, its system `code` when available and the
failed `phase`.

| `phase` | What failed | `published` |
| --- | --- | --- |
| `file-sync` | Flushing the file during a durable write | `false` for atomic writes, `true` for direct writes |
| `close` | Closing the file after a successful flush | `false` for atomic writes, `true` for direct writes |
| `cleanup` | Removing a temporary name | `true` after exclusive creation, `false` after matching the destination |
| `directory-sync` | Resolving, opening, syncing or closing a containing directory | `true` |

If cleanup and directory sync both fail after linking, the directory error
includes the earlier `cleanupError`. A failure during writing or publication
still takes precedence over cleanup. Other errors from direct writes can
leave partial data even when the error has no `published` field.
