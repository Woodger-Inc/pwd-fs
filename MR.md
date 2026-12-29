# pwd-fs 4.4.0

Record events as JSON Lines, follow a rotating log and publish complete
files without overwriting another writer's output. This release also adds
restricted directory contexts, change batches and a preview for replacing
duplicate files with hard links.

## Record a build and read the last event

A build can create its log exclusively, append a batch of events and read
just the final record. The initial write fails with `EEXIST` if another
writer already claimed the name.

```text
    writeJsonLines()        appendJsonLines()        tailJsonLines()
    atomic + wx             durable                  lines = 1
          |                       |                       |
          v                       v                       v
       started  -------->  compiled, tested  -------->  tested
```

```ts
import { createTempFs } from 'pwd-fs';

async function recordBuild() {
  await using files = await createTempFs('build-', { restricted: true });
  const log = 'events.jsonl';

  await files.writeJsonLines(log, [{ step: 'started' }], {
    atomic: true,
    flag: 'wx'
  });
  await files.appendJsonLines(log, [
    { step: 'compiled' },
    { step: 'tested' }
  ], { durable: true });

  for await (const event of files.tailJsonLines(log, { lines: 1 })) {
    console.log(event); // { step: 'tested' }
  }
}

recordBuild().catch(console.error);
```

Use `readJsonLines()` to process the full history. With `follow: true`,
`tail()` and `tailJsonLines()` wait for complete lines and follow the
path across truncation and rotation.

## Files, writers and directories

- **Control publication and flushing separately.** `atomic` publishes a
  complete file. `durable` requests a flush to storage. Both options work
  together on writes and single-file copies. Check `WriteFinalizationError.published`
  before retrying a failed operation.
- **Coordinate writers.** Use `withLock()` around a read, update or append
  when multiple processes agree to lock the same resource name.
- **Keep a fixed root.** Set `restricted: true` to catch paths outside the
  project, including in derived contexts. Use trusted directories because
  entries can change between a path check and the operation.
- **Track directory changes.** `watchChanges()` compares snapshots and yields
  batches of changes. Call `ready()` to wait for the initial snapshot.
- **Inspect storage use.** `directorySize()` counts logical bytes and
  `findDuplicates()` verifies equal contents byte for byte. Review
  `planDeduplication()` before calling `apply()`. Hard-linked names share
  file contents and metadata.

## Upgrading from 4.3.1

- The minimum Node.js version remains **24.8.0**. The package loads
  `memfs` on the first call to `createMemoryFs()`.
- Custom implementations and mocks need 18 new methods on both interfaces,
  including `append()`, `readRange()` and `opendir()`. The async interface also
  adds `tail()`, `tailJsonLines()` and `watchChanges()`.
- On memory volumes, `await files.truncate(path)` now empties the file when
  the length is omitted. Durable operations require disk storage.

[API reference](https://github.com/Woodger-Inc/pwd-fs/blob/22479890a2782177b58eabd9550f431045c8fd95/readme.md#api-reference)
· [Platform guarantees](https://github.com/Woodger-Inc/pwd-fs/blob/22479890a2782177b58eabd9550f431045c8fd95/docs/standards.md)
· [Release notes](https://github.com/Woodger-Inc/pwd-fs/blob/22479890a2782177b58eabd9550f431045c8fd95/CHANGELOG.md#440---2026-12-29)
· [Compare with v4.3.1](https://github.com/Woodger-Inc/pwd-fs/compare/v4.3.1...22479890a2782177b58eabd9550f431045c8fd95)
