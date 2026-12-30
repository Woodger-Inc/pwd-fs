# Sync Mode and Errors

## Use Synchronous I/O in a Script

`sync` uses the same base directory. Its I/O methods return values directly
and throw on failure. Synchronous calls block the event loop.

```ts
import { createFs, type FileSystemSync } from 'pwd-fs';

const files: FileSystemSync = createFs('./example-workspace').sync;
files.mkdir();
files.write('config.json', '{"enabled":true}\n', { mode: 0o600 });

const text: string = files.read('config.json');
const bytes: Buffer = files.readBuffer('config.json');
const config: unknown = files.readJson('config.json');
console.log(text, bytes.length, config);
```

## Handle Expected Failures

Handle failures at the operation itself, since a file can change between
a check and a read. For promise-based methods, catch the rejection.
[`createReadStream()`](../reference/read.md#createreadstream) reports open and
read errors on the stream. When using [`pipeline()`](../reference/read.md#stream-pipelines),
catch the rejection from `await pipeline(...)`.

This example uses an empty configuration only for a missing file.

```ts
import { createFs } from 'pwd-fs';

const files = createFs();

async function readOptionalConfig(): Promise<unknown> {
  const config = await files.readJsonIfExists('optional.json');
  return config === undefined ? {} : config;
}

readOptionalConfig().then(console.log).catch(console.error);
```

`readIfExists`, `readJsonIfExists` and `statIfExists` return `undefined` only
when the path is missing. Invalid JSON and access errors propagate.
Use `exists(path)` for an existence query.
Use `access(path, 'r')` to check read permission explicitly.

## Stop a Traversal

```ts
import { createFs } from 'pwd-fs';

async function listSource() {
  const files = createFs();
  const signal = AbortSignal.timeout(1_000);

  for await (const entry of files.walk('src', { signal })) {
    console.log(entry.path);
  }
}

listSource().catch(console.error);
```

A cancelled copy can leave a partially populated target. Recursive operations
wait for active branches to settle before rejecting.

See the [API reference](../reference/index.md) and the
[access tests](../../src/operations/access.test.ts).
