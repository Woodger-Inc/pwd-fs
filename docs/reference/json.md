# JSON and JSON Lines

[API reference](./index.md) · [Examples](https://woodger.org/pwd-fs/examples)

## `readJson`

`readJson(path: string)` → `Promise<unknown>` or `unknown` with `sync`

`readJson<T>(path: string, decode: Decoder<T>)` → `Promise<Awaited<T>>`

`sync.readJson<T>(path: string, decode: SyncDecoder<T>)` → `T`

Reads UTF-8 text and parses it with `JSON.parse`. Invalid JSON raises
`SyntaxError`. A valid value can be an object, array, primitive or `null`.
Without a decoder, narrow the result before using its properties.

`Decoder<T>` is a function `(value: unknown) => T`. Validate or transform
the parsed value and return it. TypeScript infers the result from the
decoder. The asynchronous reader awaits a returned promise. A `SyncDecoder<T>`
must return a synchronous value. A promise causes a `TypeError`.

## `readJsonIfExists`

`readJsonIfExists(path: string)` → `Promise<unknown>` or `unknown` with `sync`

`readJsonIfExists<T>(path: string, decode: Decoder<T>)` → `Promise<Awaited<T> | undefined>`

`sync.readJsonIfExists<T>(path: string, decode: SyncDecoder<T>)` → `T | undefined`

For `ENOENT` during the read, the result is `undefined` and the decoder
does not run. A JSON `null` remains `null` before decoding. Parse failures
and decoder errors propagate, even if the decoder throws an error with
code `ENOENT`. Without a decoder the type `unknown` already includes `undefined`.

## `writeJson`

`writeJson(path: string, value: unknown, options?: JsonWriteOptions)`
→ `Promise<WriteResult>` or `WriteResult` with `sync`

Serializes with `JSON.stringify` before opening the destination and writes
UTF-8 without adding a trailing newline. When you reuse an options object,
`writeJson` ignores `encoding` and `flag` and replaces the contents.
Serialization failures leave an existing file untouched. A circular
reference or a top-level `undefined` raises `TypeError`. The result follows
the [`write`](./write.md#write) rules.

| `JsonWriteOptions` | Default | Meaning |
| --- | --- | --- |
| `spaces?: number` | `0` | Indentation per level. An integer from 0 to 10 is required. Other values raise `RangeError`. |
| `mode?: number` | `0o666` | Creation permissions, subject to the process umask. |
| `parents?: boolean` | `false` | Create missing parents after successful serialization. |
| `ifChanged?: boolean` | `false` | Compare serialized UTF-8 bytes including indentation. |
| `atomic?: boolean` | `false` | Use the same [replacement rules](./write.md#atomic-writes) as `write`. |
| `durable?: boolean` | `false` | Request the same [storage synchronization](./write.md#durable-writes) as `write`. |
| `signal?: AbortSignal` | Omitted | Request cancellation of the write. |

```ts
import { createFs } from 'pwd-fs';

function decodeConfig(value: unknown) {
  if (value && typeof value === 'object' && 'port' in value && typeof value.port === 'number') {
    return { port: value.port };
  }
  throw new TypeError('Expected a numeric port');
}

async function loadConfig() {
  const fs = createFs();
  const file = 'config/app.json';
  await fs.writeJson(file, { port: 3000 }, { parents: true, spaces: 2, atomic: true });
  const config = await fs.readJson(file, decodeConfig);
  console.log(config.port); // 3000
  const local = fs.sync.readJsonIfExists('config/local.json', decodeConfig);
  console.log(local?.port ?? config.port);
}

loadConfig().catch(console.error);
```

## `updateJson`

`updateJson<T>(path: string, decode: Decoder<T>, transform: Updater<Awaited<T>>, options?: JsonUpdateOptions)`
→ `Promise<WriteResult>`

`sync.updateJson<T>(path: string, decode: SyncDecoder<T>, transform: SyncUpdater<T>, options?: JsonUpdateOptions)`
→ `WriteResult`

Reads existing UTF-8 JSON and passes the parsed value to the required
[decoder](#readjson). The decoder determines the type that `transform`
receives and returns. The async interface awaits both callbacks. The sync
interface rejects a promise from either callback with `TypeError`.

`JsonUpdateOptions` accepts `spaces`, `atomic`, `durable`, `ifChanged` and `signal`
with the same defaults as [`writeJson`](#writejson). Only the transformed
value is serialized, so preserve any fields you want to keep. With
`ifChanged: true`, changes in formatting count as changes to the file.
Read, parse, callback and serialization errors all stop the update before
the write. Concurrent calls follow the same [update ordering](./write.md#update-ordering)
as `update()`.

```ts
import { createTempFs } from 'pwd-fs';

function decodeCount(value: unknown) {
  if (typeof value !== 'number') throw new TypeError('Expected a number');
  return value;
}

async function countBuilds() {
  await using files = await createTempFs();
  await files.writeJson('builds.json', 0);
  const increment = () => files.updateJson(
    'builds.json', decodeCount, count => count + 1, { atomic: true }
  );

  await Promise.all([increment(), increment()]);
  console.log(files.sync.readJson('builds.json', decodeCount)); // 2
}

countBuilds().catch(console.error);
```

## JSON Lines

Use [JSON Lines](https://jsonlines.org/) for logs, exported records and
replayable event streams. Each line contains one complete JSON value.

```text
  Iterable / AsyncIterable                     readJsonLines()
            |                                        ^
            v                                        |
  JSON.stringify(value)                       Optional decoder
            |                                        ^
            v                                        |
         Add LF                               JSON.parse(line)
            |                                        ^
            v                                        |
   writeJsonLines()   ----->  events.jsonl  ----->  Read one line
   appendJsonLines()
```

```ts
import { createTempFs } from 'pwd-fs';

async function record() {
  await using files = await createTempFs();
  const path = 'runs/events.jsonl';

  await files.writeJsonLines(path, [{ id: 1 }, { id: 2 }], {
    parents: true, atomic: true, flag: 'wx'
  });
  await files.appendJsonLines(path, [{ id: 3 }]);

  const ids = files.readJsonLines(path, (value, { lineNumber }) => {
    if (value && typeof value === 'object' && 'id' in value && typeof value.id === 'number') {
      return value.id;
    }
    throw new TypeError('Expected a numeric id on line ' + lineNumber);
  }, { maxLineBytes: 64 * 1024 });

  for await (const id of ids) console.log(id); // 1, 2, 3
}

record().catch(console.error);
```

### `readJsonLines`

`readJsonLines(path: string, options?: JsonLinesReadOptions)`
→ `AsyncIterableIterator<unknown>` or `IterableIterator<unknown>` with `sync`

`readJsonLines<T>(path: string, decode: JsonLineDecoder<T>, options?: JsonLinesReadOptions)`
→ `AsyncIterableIterator<Awaited<T>>`

`sync.readJsonLines<T>(path: string, decode: SyncJsonLineDecoder<T>, options?: JsonLinesReadOptions)`
→ `IterableIterator<T>`

Opens on the first iteration. Accepts LF, CRLF and a complete final value
without a newline. An empty file yields no values. Blank lines, a byte order
mark, invalid UTF-8 or malformed JSON raise `SyntaxError` with the absolute
`path`, one-based `lineNumber` and original `cause`.

- The optional decoder receives the parsed value and a `JsonLineInfo` object
  with `path`, `lineNumber` and the original `line` without its line ending.
  Async iteration awaits each decoder. Decoder errors propagate unchanged.
- `maxLineBytes` is a positive safe integer. It limits each record in bytes,
  excluding LF or CRLF. The reader checks unfinished lines across blocks.
  Exceeding the limit raises `RangeError` with `path` and `lineNumber`.
  By default a single record can grow to the runtime's memory limits.
- `signal` requests cancellation between blocks and records. Breaking out
  of the loop closes the file.

### `writeJsonLines`

`writeJsonLines(path: string, records: Iterable<unknown> | AsyncIterable<unknown>, options?: JsonLinesWriteOptions)`
→ `Promise<WriteResult>`

`sync.writeJsonLines(path: string, records: Iterable<unknown>, options?: JsonLinesWriteOptions)`
→ `WriteResult`

Writes each input value as compact UTF-8 JSON followed by LF. The writer
consumes the source once and waits for each write before requesting the
next value. Pass a single value in an array. For example, `['hello']`
writes one JSON string. Use [`write`](./write.md#write) for already encoded bytes.

Supports `parents`, `mode`, `signal`, `atomic`, `durable`, `flag` (`'w'` or `'wx'`) and
`ifChanged` from [write options](./write.md#write). Conditional writes require
`atomic: true` and the default replacement flag. See
[exclusive creation](./write.md#atomic-writes) to publish a complete new file.
An empty source writes an empty file.

Serialization failures such as a `bigint` or circular reference raise
`TypeError` with `path`, the input record's one-based `lineNumber` and
`cause`. Direct writes can leave a partial file. Atomic writes discard
incomplete output on failure.

### `appendJsonLines`

`appendJsonLines(path: string, records: Iterable<unknown> | AsyncIterable<unknown>, options?: JsonLinesAppendOptions)`
→ `Promise<WriteResult>`

`sync.appendJsonLines(path: string, records: Iterable<unknown>, options?: JsonLinesAppendOptions)`
→ `WriteResult`

Uses the same encoding and input rules as `writeJsonLines`. Accepts
`parents`, `mode`, [`durable`](./write.md#durable-writes) and `signal`. Creates a missing
file. Before appending the first record to a nonempty file, it reads the
last byte and supplies a missing LF. This requires read access. Existing
records are left unvalidated. An empty source adds no bytes.

Appends are direct. A failure can leave earlier records in place. Coordinate
concurrent writers in the application to avoid interleaving records or
inserting extra separators.

Use finite batches when recording a long-running stream. With `durable: true`,
each successful call completes the synchronization steps for that batch.

```ts
import { createFs } from 'pwd-fs';

const files = createFs();
const batch = [{ id: 1 }, { id: 2 }];
files.appendJsonLines('logs/events.jsonl', batch, {
  parents: true,
  durable: true
}).catch(console.error);
```

```text
     Open for append
            |
            v
    Append all records ------> Readers can see new bytes
            |
            v
     Sync file once ---------> Failure can leave the batch visible
            |
            v
        Close file
            |
            v
  Sync directories (POSIX)
            |
            v
        'written'
```

If a [`WriteFinalizationError`](./write.md#writefinalizationerror) reports
`published: true`, replaying the batch can duplicate records.

### `tailJsonLines`

`tailJsonLines(path: string, options?: TailOptions)` → `AsyncIterableIterator<unknown>`

`tailJsonLines<T>(path: string, decode: JsonLineDecoder<T>, options?: TailOptions)`
→ `AsyncIterableIterator<Awaited<T>>`

Uses the [`tail` options and rotation rules](./read.md#tail) and the strict UTF-8
parser from [`readJsonLines`](#readjsonlines). Only selected lines are parsed.
The decoder receives the original line, absolute path and a one-based
`lineNumber` relative to the selected suffix. Numbering restarts after a
detected truncation or replacement. Errors use the same numbering.

With `follow: true`, even a valid JSON value waits for a newline. For
example, writing `1` and then `2\n` yields the single number `12`.

```ts
import { createFs } from 'pwd-fs';

export async function followEvents(signal: AbortSignal) {
  const files = createFs('./recordings');
  const events = files.tailJsonLines('events.jsonl', (value, { lineNumber }) => {
    if (value && typeof value === 'object' && 'id' in value && typeof value.id === 'number') {
      return value.id;
    }
    throw new TypeError('Missing event id on line ' + lineNumber);
  }, { lines: 0, follow: true, maxLineBytes: 64 * 1024, signal });

  for await (const id of events) console.log(id); // number
}
```
