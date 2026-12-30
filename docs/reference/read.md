# Reading and Streams

[API reference](./index.md) · [Examples](https://woodger.org/pwd-fs/examples)

## `open`

`open(path: string, flags?: string | number, mode?: number)` → `Promise<FileHandle>`

On disk, opens a file relative to `pwd` and returns a native
[Node.js FileHandle](https://nodejs.org/docs/latest-v24.x/api/fs.html#class-filehandle).
Memory contexts reject this call with `ENOTSUP`.
Use it for positional I/O, truncation or synchronization. The default flag
is `'r'` for reading. Use `'r+'` to update an existing file or `'wx+'` to
create one exclusively for reading and writing. Numeric flags also work.
The creation mode defaults to `0o666` before the process umask. The parent
must exist. Errors such as `ENOENT` and `EEXIST` retain their native codes.

```ts
import { createTempFs } from 'pwd-fs';

async function edit() {
  await using files = await createTempFs();
  await using file = await files.open('data.bin', 'wx+', 0o600);
  await file.write('abcdef');
  await file.truncate(4);
  await file.sync();
}

edit().catch(console.error);
```

The caller owns the handle. `await using` closes it when the block exits.
Otherwise call `await file.close()` in a `finally` block. Closing a handle
leaves the file on disk. Writes through the handle take effect directly.

## `read`

`read(path: string, options?: BufferEncoding | ReadOptions)`
→ `Promise<string>` or `string` with `sync`

Reads the entire file as text. Pass an encoding directly or supply
`ReadOptions`. For example, `read('logo.png', 'base64')` returns a string
containing the Base64 representation of the file.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `encoding` | `BufferEncoding` | `'utf8'` | How to turn the bytes into a string. See [Node.js encodings](https://nodejs.org/api/buffer.html#buffers-and-character-encodings). |
| `flag` | `string` | `'r'` | How to open the file. See [Node.js file flags](https://nodejs.org/docs/latest-v24.x/api/fs.html#file-system-flags). |
| `signal` | `AbortSignal` | Omitted | Requests cancellation of the read. |

## `readIfExists`

`readIfExists(path: string, options?: BufferEncoding | ReadOptions)`
→ `Promise<string | undefined>` or `string | undefined` with `sync`

Accepts the same options as [`read`](#read). A missing file or link target
(`ENOENT`) returns `undefined`. An empty file returns `''`. Other errors
propagate. For a default value, use `(await fs.readIfExists('.env')) ?? ''`.

## `readBuffer`

`readBuffer(path: string, options?: Omit<ReadOptions, 'encoding'>)`
→ `Promise<Buffer>` or `Buffer` with `sync`

Reads raw bytes. Accepts the same `flag` and `signal` as `read`. Both
methods raise `ENOENT` for a missing file with the default read flag.

```ts
import { createFs } from 'pwd-fs';

async function readSample() {
  const fs = createFs();
  await fs.write('sample.bin', new Uint8Array([0, 255, 16]));

  const bytes = await fs.readBuffer('sample.bin');
  const hex = fs.sync.read('sample.bin', { encoding: 'hex' });
  console.log(bytes.length, hex); // 3 00ff10
}

readSample().catch(console.error);
```

## `readBufferIfExists`

`readBufferIfExists(path: string, options?: Omit<ReadOptions, 'encoding'>)`
→ `Promise<Buffer | undefined>` or `Buffer | undefined` with `sync`

Accepts the same options as [`readBuffer`](#readbuffer). An empty file
returns a zero-length buffer. Only `ENOENT` returns `undefined`.

## `readRange`

`readRange(path: string, options: ReadRangeOptions)`
→ `Promise<Buffer>` or `Buffer` with `sync`

Reads up to `length` bytes starting at `offset` (default `0`). Both values
must be non-negative safe integers, as must their sum. Pass `signal` to
request cancellation. The result ends at EOF and can be empty. The method
opens the file even for a zero-length request.

```ts
const header = await fs.readRange('image.png', { length: 8 });
const chunk = await fs.readRange('image.png', { offset: 8, length: 4 });
```

## `readLines`

`readLines(path: string, options?: BufferEncoding | ReadOptions)`
→ `AsyncIterableIterator<string>` or `IterableIterator<string>` with `sync`

Reads text in blocks using the same options as [`read`](#read). UTF-8 is
the default. Each iteration yields one line without its LF or CRLF ending.
Blank lines yield `''`. A lone CR stays in the text. An empty file yields
no lines, and a final newline adds no extra line.

The iterator opens the file on the first `next()` and buffers up to one
unfinished line between reads. It checks `signal` before opening, between
reads and between lines. Finishing the loop, leaving it early or encountering
an error closes the file. If you call `next()` manually and stop early,
use `await iterator.return?.()` or `iterator.return?.()` with `sync`.

```ts
import { createTempFs } from 'pwd-fs';

async function scanLog() {
  await using files = await createTempFs();
  await files.write('app.log', 'Ready\r\nERROR timeout\nDone');

  for await (const line of files.readLines('app.log')) {
    if (!line.startsWith('ERROR')) continue;
    console.log(line); // ERROR timeout
    break;
  }
}

scanLog().catch(console.error);
```

For synchronous iteration, use `for (const line of files.sync.readLines('app.log'))`.

## `tail`

`tail(path: string, options?: TailOptions)` → `AsyncIterableIterator<string>`

Reads the last 10 UTF-8 lines of a regular file in their original order.
The first iteration locates the requested suffix by scanning backwards in
64 KiB blocks. The reader then moves forwards, keeping one unfinished line
between reads. It strips LF and CRLF and preserves blank lines.

```ts
import { createTempFs } from 'pwd-fs';

async function followLog() {
  await using files = await createTempFs();
  await files.write('app.log', 'started\nready\n');
  const recent = await Array.fromAsync(files.tail('app.log', { lines: 1 }));
  console.log(recent); // ['ready']

  const options = { lines: 1, follow: true, signal: AbortSignal.timeout(5000) };
  for await (const line of files.tail('app.log', options)) {
    console.log(line); // ready, then done
    if (line === 'done') break;
    await files.append('app.log', 'done\n');
  }
}

followLog().catch(console.error);
```

Both `tail` and [`tailJsonLines`](./json.md#tailjsonlines) accept `TailOptions` on
disk and memory volumes. Both are async-only.

| Option | Default | Behavior |
| --- | --- | --- |
| `lines?: number` | `10` | Non-negative safe integer. Select the last N lines on the initial open. Zero skips completed history. |
| `follow?: boolean` | `false` | Keep reading the same path across appends, truncation and rotation. |
| `pollInterval?: number` | `1000` | Recheck the path after this many milliseconds without a notification. Accepts integers from 1 through 2147483647. |
| `maxLineBytes?: number` | Unlimited | Positive safe integer. Limit each selected line in bytes, excluding LF or CRLF. A longer line raises `RangeError` with `path` and `lineNumber`. |
| `signal?: AbortSignal` | Omitted | Stop reading and reject a pending read with the cancellation reason. |

With `follow: false`, the last line counts even without a newline. A missing
file raises `ENOENT`. With `follow: true`, the reader counts only completed
lines and waits for LF before yielding a partial line. This includes a
fragment already present when starting with `lines: 0`. If the path is
missing, the reader waits for creation and starts at byte zero.

```text
        Find the last N lines
                  |
                  v
       Read complete lines <---------------------+
                  |                              |
                  v                              |
     Directory event or poll timer               |
                  |                              |
                  v                              |
         Check path and size                     |
                  |                              |
      +-----------+-----------+                  |
      |           |           |                  |
    Append     Truncate    Replace               |
      |           |           |                  |
    Resume      Reset       Reopen               |
      |           |           |                  |
      +-----------+-----------+------------------+
```

The reader watches the parent directory and rechecks the path periodically,
even if native notifications fail. On replacement it drains complete lines
visible on the old handle, discards any unfinished fragment and starts the
new file from the beginning. Detected truncation also resets the reader.
Updates can be missed if several files rotate between checks or a rewrite
recreates the sampled bytes. See the [platform guarantees](../standards.md#following-files).

Breaking out of the loop closes the handle and subscription. When using
`next()` manually, call `await iterator.return?.()` to stop, including
while a read is waiting for a change.

## `openBlob`

`openBlob(path: string, options?: OpenBlobOptions)` → `Promise<Blob>`

On disk, opens a file as a [file-backed Blob](https://nodejs.org/docs/latest-v24.x/api/fs.html#fsopenasblobpath-options)
without loading its contents into memory. Pass the result to `FormData`
or use `blob.stream()` to read it in chunks. The method follows symbolic
links. A missing file raises `ENOENT` and a directory raises `EISDIR`.

| `OpenBlobOptions` | Default | Meaning |
| --- | --- | --- |
| `type?: string` | `''` | MIME type for the Blob. The filename does not determine the type. |
| `signal?: AbortSignal` | Omitted | Request cancellation while opening the file. Later reads use the Blob's own API. |

In memory, the Blob retains the bytes it contained when opened.
On disk, keep the file available and unchanged until all reads or uploads finish.
Changing it can cause a later read to fail with a `DOMException`. When
using a temporary context, finish consuming the Blob before the context
goes out of scope.

```ts
import { createTempFs } from 'pwd-fs';

async function prepareReport() {
  await using files = await createTempFs();
  await files.write('report.txt', 'Ready');
  const report = await files.openBlob('report.txt', { type: 'text/plain' });

  const form = new FormData();
  form.append('document', report, 'report.txt');
  const part = form.get('document');
  if (part instanceof File) {
    console.log(part.name, part.type, await part.text()); // report.txt text/plain Ready
  }
}

prepareReport().catch(console.error);
```

## `createReadStream`

`createReadStream(path: string, options?: BufferEncoding | ReadStreamOptions)`
→ `ReadStream`

Returns a native [Node.js file stream](https://nodejs.org/docs/latest-v24.x/api/fs.html#fscreatereadstreampath-options)
for the path resolved against `pwd`. Pass it directly to [`write()`](./write.md#streaming-writes)
or [`pipeline()`](#stream-pipelines), or read chunks with `for await...of`.
The stream yields `Buffer` chunks by default. Pass `'utf8'` or
`{ encoding: 'utf8' }` for strings.

| `ReadStreamOptions` | Default | Meaning |
| --- | --- | --- |
| `start?: number` | `0` | First byte to read, counting from zero. |
| `end?: number` | End of file | Last byte to read, inclusive. |
| `encoding?: BufferEncoding` | Omitted | Decode bytes into strings across chunk boundaries. |
| `highWaterMark?: number` | `65536` | Buffer threshold in bytes. Must be a positive safe integer. |
| `signal?: AbortSignal` | Omitted | Destroy the stream with an `AbortError` on cancellation. |

For a file containing `ABCDEFGH`, the range `{ start: 2, end: 5 }` reads
four bytes. Offsets refer to bytes even when decoding text, so a range
can split a multibyte character.

```text
                    start        end
                      |           |
                      v           v
Byte offset   0   1   2   3   4   5   6   7
File          A   B   C   D   E   F   G   H
                      +-----------+
                            |
                            v
                          CDEF
```

An invalid range or buffer threshold throws immediately. Opening the file
happens asynchronously. Start consuming the stream right away or attach an
`error` listener to handle failures such as `ENOENT`. The stream closes its
file on completion or error. Call `stream.destroy()` if you abandon it.

## `createWriteStream`

`createWriteStream(path: string, options?: BufferEncoding | WriteStreamOptions)`
→ `WriteStream`

Returns a native [Node.js write stream](https://nodejs.org/docs/latest-v24.x/api/fs.html#fscreatewritestreampath-options)
for direct output under the usual context path rules. The parent must
exist. Pass the stream to `pipeline()` or call `end()` and await
`finished()` from `node:stream/promises`. The stream owns its descriptor
and closes it on completion or error. Call `destroy()` if you abandon it.

| `WriteStreamOptions` | Default | Meaning |
| --- | --- | --- |
| `flag?: string` | `'w'` | Truncate on open. Use `'a'` to append, `'wx'` for exclusive creation or `'r+'` to update an existing file. |
| `mode?: number` | `0o666` | Permissions requested for a new file before the process umask. |
| `start?: number` | Omitted | Byte offset for positional writes. Use with `'r+'` to preserve surrounding bytes. |
| `encoding?: BufferEncoding` | `'utf8'` | Encode string chunks. A string option is shorthand for this field. |
| `highWaterMark?: number` | Node.js default | Positive safe integer controlling the buffer threshold in bytes. |
| `signal?: AbortSignal` | Omitted | Reject an already cancelled request synchronously. Later cancellation destroys the stream. |

```ts
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { createTempFs } from 'pwd-fs';

async function compress() {
  await using files = await createTempFs();
  await files.write('app.log', 'started\nfinished\n');
  await pipeline(
    files.createReadStream('app.log'),
    createGzip(),
    files.createWriteStream('app.log.gz', { flag: 'wx' })
  );
}

compress().catch(console.error);
```

An invalid offset or buffer threshold throws immediately. Opening errors
such as `ENOENT` and `EEXIST` arrive through the stream. A direct write
can leave a partial file on failure. For parent creation, atomic replacement
or conditional output, pass the last stage to [`write()`](#stream-pipelines).

## Stream Pipelines

Use [`pipeline()`](https://nodejs.org/docs/latest-v24.x/api/stream.html#streampipelinesource-transforms-destination-options)
to connect a source, a transform and a destination. The last function
passes the transformed chunks to `write()` and returns its result.

```text
+-------------------------- pipeline() --------------------------+

      pwd-fs                  Node.js                 pwd-fs
+----------------+      +----------------+      +----------------+
|                |      |                |      |                |
|     Source     | ---> |   Transform    | ---> |  Destination   |
|                |      |                |      |                |
+----------------+      +----------------+      +----------------+
createReadStream()      Transform               createWriteStream()
readLines()             AsyncGenerator          write()
openBlob()                                        atomic, ifChanged
  -> blob.stream()                                parents, signal
```

This example compresses a log without loading the entire file into memory.
The same signal cancels the pipeline and the write. The archive appears
at its final path only after gzip finishes and the temporary file closes.

```ts
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { createTempFs } from 'pwd-fs';

async function compress() {
  await using files = await createTempFs();
  await files.write('app.log', 'started\nfinished\n');
  const signal = AbortSignal.timeout(30_000);

  const result = await pipeline(
    files.createReadStream('app.log', { signal }),
    createGzip(),
    source => files.write('backup/app.log.gz', source, {
      atomic: true,
      parents: true,
      signal
    }),
    { signal }
  );

  console.log(result); // written
}

compress().catch(console.error);
```

For line-by-line transforms, [`readLines()`](#readlines) removes line
endings. Yield each output line with its own `\n` to keep records separate.
For a Web stream, call `blob.stream()` on the result of [`openBlob()`](#openblob).
