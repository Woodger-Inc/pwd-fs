# pwd-fs 4.2.0

Version 4.2 adds streaming reads and writes to directory contexts.
You can now transform a file or save a sequence of records without
collecting the entire input in memory. The minimum Node.js version
remains **24.8.0**.

## What's new

- `createReadStream()` returns a native Node.js `ReadStream` immediately.
  Read a whole file or an inclusive byte range. Choose a text encoding,
  set `highWaterMark` or cancel with an `AbortSignal`.
- Async `write()` accepts an `Iterable`, an `AsyncIterable` or a Node.js
  `Readable` of strings or byte arrays. It writes chunks in order, waits
  for each write before requesting the next chunk and adds no separators.
- Streaming writes support `parents`, `atomic` and `signal`. With
  `atomic: true`, the destination changes only after the source finishes
  and the temporary file closes.

## Example

Write a log from a sequence of strings, then compress it with Node.js
and publish the archive atomically.

```text
+-------------------------- pipeline() ---------------------------+

+--------------------+    +--------------+    +-------------------+
| createReadStream() | -> | createGzip() | -> | write()           |
| app.log            |    |              |    | backup/app.log.gz |
+--------------------+    +--------------+    +-------------------+
```

```ts
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { createTempFs } from 'pwd-fs';

async function archiveLog() {
  await using files = await createTempFs();
  await files.write('app.log', ['started\n', 'finished\n']);

  const result = await pipeline(
    files.createReadStream('app.log'),
    createGzip(),
    source => files.write('backup/app.log.gz', source, {
      parents: true,
      atomic: true
    })
  );

  console.log(result); // written
}

archiveLog().catch(console.error);
```

## Upgrading from 4.1

Existing calls that write a string or a byte array still work. If you
implement or mock `FileSystem`, add `createReadStream()` and widen the
input of `write()` to `WriteData`. The package exports `ReadStreamOptions`,
`WriteChunk` and `WriteData` as TypeScript types. `FileSystemSync` is unchanged.

Streaming writes return `'written'` on success. Passing `ifChanged: true`
with a streaming source raises `TypeError` before iteration. An ordinary
write can leave partial output on failure or cancellation. Cancelling a
write destroys its Node.js `Readable`, even before the first read.

## Fixes

- `writeJson()` ignores unrelated `encoding` and `flag` fields in shared
  options, so a text append setting cannot corrupt a JSON file.
- `copyTo()` and `copyInto()` check nested filters before replacing an
  existing destination even if shared options include `recursive: false`.

[API reference](https://github.com/Woodger-Inc/pwd-fs/blob/d0cf7c73895263dc2abb8398d357e10d5bded8ac/readme.md#api-reference)
· [Full changelog](https://github.com/Woodger-Inc/pwd-fs/blob/d0cf7c73895263dc2abb8398d357e10d5bded8ac/CHANGELOG.md#420---2026-12-20)
· [Compare with v4.1.0](https://github.com/Woodger-Inc/pwd-fs/compare/v4.1.0...d0cf7c73895263dc2abb8398d357e10d5bded8ac)
