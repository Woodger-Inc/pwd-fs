# pwd-fs 4.1.0

Version 4.1 adds line-by-line reads, ordered updates to text and JSON files,
file hashing, byte comparisons and file-backed Blobs. The minimum Node.js
version remains **24.8.0**.

## What's new

- Read a log with `readLines()`. The iterator closes the file when you
  finish reading or leave the loop early.
- Transform an existing file with `update()` or `updateJson()`. Use
  `atomic: true` to replace the file in one rename and `ifChanged: true`
  to skip a write when the bytes match.
- Compute a digest with `hash()` or compare files byte for byte with
  `equals()`. Both read in blocks. The default digest is SHA-256 in hex.
- Pass a file to `FormData` with `openBlob()`. Keep the file available
  and unchanged until the upload finishes.

All six methods accept an `AbortSignal`. Every method except `openBlob()`
also has a synchronous counterpart under `fs.sync`. If you maintain a
mock or custom implementation of `FileSystem` or `FileSystemSync`, add
the corresponding methods.

## Example

This example counts errors in a build log and adds them to a running
total without loading the whole log into memory.

```ts
import { createTempFs } from 'pwd-fs';

function decodeCount(value: unknown) {
  if (typeof value !== 'number') throw new TypeError('Expected a number');
  return value;
}

async function countErrors() {
  await using files = await createTempFs();
  await files.write('build.log', 'Started\nERROR missing input\nFinished\n');
  await files.writeJson('total.json', 2);

  let errors = 0;
  for await (const line of files.readLines('build.log')) {
    if (line.startsWith('ERROR ')) errors++;
  }

  await files.updateJson('total.json', decodeCount, total => total + errors, {
    atomic: true,
    ifChanged: true
  });
  console.log(await files.readJson('total.json', decodeCount)); // 3
}

countErrors().catch(console.error);
```

## Update ordering

Async updates to the same resolved path run in call order across contexts
that share one loaded copy of `pwd-fs`. A synchronous or nested update of
a busy path raises `ERR_FS_UPDATE_BUSY`. Direct writes, aliases of the same
file and other processes can still change the file independently.

## Fixes

Synchronous JSON reads and updates throw `TypeError` when a callback returns
a promise. A rejected promise from another JavaScript context no longer
triggers an additional unhandled rejection.

[API reference](https://github.com/Woodger-Inc/pwd-fs/blob/8e3a5669613610eb2ad79ee14f79c16f58043bee/readme.md#api-reference)
· [Full changelog](https://github.com/Woodger-Inc/pwd-fs/blob/8e3a5669613610eb2ad79ee14f79c16f58043bee/CHANGELOG.md#410---2026-12-20)
· [Compare with v4.0.0](https://github.com/Woodger-Inc/pwd-fs/compare/v4.0.0...8e3a5669613610eb2ad79ee14f79c16f58043bee)
