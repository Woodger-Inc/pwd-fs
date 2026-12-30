# Watching for Changes

[API reference](./index.md) · [Examples](https://woodger.org/pwd-fs/examples)

## `watch`

`watch(path?: string, options?: WatchOptions)` → `AsyncIterableIterator<WatchEvent>`

Observes a file or directory, defaulting to `pwd`. The first `next()`
opens a watcher on the selected volume. Breaking out of the loop or calling `return()`
closes it and completes pending reads. The synchronous interface has
no watcher.

- `recursive?: boolean` includes nested directories where supported.
  The default is `false`.
- `maxQueue?: number` limits pending notifications to a positive safe
  integer, defaulting to `2048`.
- `signal?: AbortSignal` closes the watcher and rejects a pending or
  subsequent read with the cancellation reason.

A `'change'` event has a `path` relative to `pwd`. The entry may have
appeared, changed or disappeared. Node.js can supply a single name for
a rename, so the library does not infer a pair of paths. A `'rescan'`
event points to the watched path. Its `reason` is `'unknown'` when a
name is missing or ambiguous. For example, the watched directory and
a child can share the same name. The reason is `'overflow'` when the
bounded queue discards notifications.

```text
    Native notification
             |
      +------+------+
      |             |
  Known name   Unknown or overflow
      |             |
   change         rescan
      |             |
      v             v
  Check path   snapshot() + diff()
```

```ts
import { createTempFs } from 'pwd-fs';

async function observe() {
  await using files = await createTempFs();
  const events = files.watch('.', { signal: AbortSignal.timeout(5000) });
  try {
    const next = events.next();
    await files.write('status.txt', 'ready');
    const event = await next;
    if (!event.done) console.log(event.value.type, event.value.path);
  } finally {
    await events.return?.();
  }
}

observe().catch(console.error);
```

Notifications can be coalesced or lost by the OS without an explicit
warning. Reconcile periodically when completeness matters. Reopen a
file watcher after replacing the watched file, or watch the containing
directory. See [Node.js watch caveats](https://nodejs.org/docs/latest-v24.x/api/fs.html#caveats).
Use [`watchChanges()`](#watchchanges) to compare directory contents automatically.

## `watchChanges`

`watchChanges(path?: string, options?: WatchChangesOptions)` → `ChangeWatcher`

Yields nonempty batches of `readonly SnapshotChange[]` for a directory,
defaulting to `pwd`. A batch describes the differences between two scans.
Each entry has a `path` relative to `pwd` and a `type` of `'added'`,
`'removed'`, `'modified'` or `'typeChanged'`. Paths use native separators
and sort in code unit order. A rename appears as removal and addition.

The first `next()` starts observation and takes the initial snapshot.
Existing entries form the baseline. If your own code will make the first
change, call `await watcher.ready()` first. It starts the same subscription
and waits for the baseline without consuming a batch.

```ts
import { createTempFs } from 'pwd-fs';

async function observeChanges() {
  await using files = await createTempFs();
  await files.mkdir('src');
  const watcher = files.watchChanges('src', {
    recursive: true,
    exclude: ['**/node_modules'],
    debounce: 100,
    rescanInterval: 1000,
    signal: AbortSignal.timeout(5000)
  });

  try {
    await watcher.ready();
    await files.write('src/main.ts', 'export {}');
    for await (const changes of watcher) {
      for (const change of changes) console.log(change.type, change.path);
      break;
    }
  } finally {
    await watcher.return();
  }
}

observeChanges().catch(console.error);
```

```text
     watch() notifications           Periodic check
              |                         (optional)
              v                             |
      Wait for quiet                        |
              |                             |
              +-------------+---------------+
                            |
                            v
   Previous snapshot    Current snapshot
           |                    |
           +---------+----------+
                     |
                     v
                   diff()
                     |
                     v
              Nonempty batch
```

| `WatchChangesOptions` | Default | Meaning |
| --- | --- | --- |
| `recursive?: boolean` | `false` | Scan immediate children. Enable to include descendants. |
| `debounce?: number` | `100` | Wait for this many milliseconds of quiet after a notification. Zero schedules an immediate scan. |
| `rescanInterval?: number` | `0` | Periodically check for missed notifications. Zero disables polling. |
| `exclude?: readonly string[]` | Include all | Skip matching entries and subtrees. Patterns are relative to the selected directory. |
| `hash?: boolean` | `false` | Compare SHA-256 digests instead of modification times for equal-sized files. Reads every selected file on every scan. |
| `concurrency?: number` | `8` | Limit active scan branches to a positive safe integer. |
| `maxQueue?: number` | `2048` | Bound the underlying [`watch()`](#watch) queue. An overflow requests a fresh scan. |
| `signal?: AbortSignal` | Omitted | Close the subscription and reject pending reads with the cancellation reason. |

Both delays accept integers from 0 through 2147483647 milliseconds.
The periodic check can trigger a scan during a continuous burst. While
the consumer processes a batch, the watcher remembers the need to scan
again. A new scan waits for the next read. Breaking out of the loop or
calling `return()` closes the watcher and completes pending reads.

A file created and deleted between scans can go unseen. A scan can
also observe a tree mid-update. The [snapshot rules](./sync.md#snapshot) apply
to symbolic links. For raw notifications about a single file, use
[`watch()`](#watch).
