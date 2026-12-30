# Search and Traversal

[API reference](./index.md) · [Examples](https://woodger.org/pwd-fs/examples)

## `findUp`

`findUp(name: string, options?: FindUpOptions)`
→ `Promise<string | undefined>` or `string | undefined` with `sync`

Searches `pwd` and its ancestors for a single name such as `'package.json'`
or `'.git'`. Returns the nearest matching absolute path. Only `ENOENT`
counts as a missing candidate. A search without a match returns `undefined`.

- `stopAt?: string` includes the last directory to check. It defaults to
  the [restricted root](./contexts.md#restricted-contexts) or the volume root.
  Pass an absolute path or an ancestor relative to `pwd`.
  A boundary outside the ancestor chain raises `RangeError`.
- `type?: EntryType` selects a file, directory, symlink or other entry.
  The check inspects the link itself, including when its target is missing.
- `signal?: AbortSignal` cancels the search between lookups.

```ts
import { createTempFs } from 'pwd-fs';

async function locate() {
  await using project = await createTempFs();
  await project.writeJson('package.json', { name: 'demo' });
  const src = project.at('packages/app/src');
  await src.mkdir();
  const file = await src.findUp('package.json', { type: 'file', stopAt: project.pwd });
  if (file) console.log(await src.readJson(file));
}

locate().catch(console.error);
```

## `glob`

`glob(pattern: string | readonly string[], options?: GlobOptions)`
→ `AsyncIterableIterator<string>` or `string[]` with `sync`

Searches from `pwd` using [Node.js glob patterns](https://nodejs.org/docs/latest-v24.x/api/fs.html#fspromisesglobpattern-options).
Pass one pattern or an array of alternatives. The results are paths relative
to `pwd` with native separators, ready to pass to `read` or another context
method. An unmatched pattern produces no results. Order is unspecified.

| `GlobOptions` | Default | Meaning |
| --- | --- | --- |
| `type?: EntryType` | All types | Select `'file'`, `'directory'`, `'symlink'` or `'other'`. A directory named `lib.ts` can also match `'**/*.ts'`. |
| `exclude?: readonly string[]` | Include all | Exclude patterns relative to `pwd`. |
| `signal?: AbortSignal` | Omitted | Check cancellation before starting and between asynchronous matches. |

```ts
import { createTempFs } from 'pwd-fs';

async function listModules() {
  await using project = await createTempFs();
  const src = project.at('src');
  await src.write('lib/main.ts', 'export const value = 42;', { parents: true });
  await src.write('lib/main.test.ts', 'test');

  const modules = src.glob(['**/*.ts', '**/*.tsx'], {
    type: 'file',
    exclude: ['**/*.test.ts']
  });
  console.log(await Array.fromAsync(modules)); // ['lib/main.ts'] on POSIX
  console.log(src.sync.glob('*', { type: 'directory' })); // ['lib']
}

listModules().catch(console.error);
```

By default `glob` uses the installed Node.js version's handling of dotfiles and
directory links. In [restricted contexts](./contexts.md#restricted-contexts), a literal
prefix such as `src/` in `src/**/*.ts` can follow links within `root`.
The remaining pattern uses `path.matchesGlob` on a checked walk. Wildcards
can match a link itself and never descend through it. Exclusions apply to
paths relative to `pwd`. For example, `exclude: ['build']` skips a child
named `build` even when the working directory is also named `build`.
Use [`walk`](#walk) for explicit link policies, depth
limits or entry metadata. Cancellation cannot interrupt a native glob
operation already in progress.

## `walk`

`walk(path?: string, options?: WalkOptions)`
→ `AsyncIterableIterator<WalkEntry>` or `IterableIterator<WalkEntry>` with `sync`

Yields descendants depth first, starting at `'.'` by default. The starting
directory is excluded. A directory is yielded before its children, and
siblings follow filesystem order. The iterator reads one directory listing
at a time as iteration advances. Stop early with `break`.

| `WalkOptions` | Default | Meaning |
| --- | --- | --- |
| `maxDepth?: number` | Unlimited | A non-negative safe integer. `0` yields nothing, `1` visits immediate children. Invalid values raise `RangeError`. |
| `exclude?: readonly string[]` | Include all | Match paths relative to the starting directory. Skip matches and descendants before following links or calling `filter`. |
| `filter?: (entry: WalkEntry) => boolean` | Include all | Return `false` synchronously to omit the entry and skip its entire subtree. |
| `symlinks?: SymlinkPolicy` | `'preserve'` | Controls which links appear and whether to descend through them. |
| `signal?: AbortSignal` | Omitted | Stop traversal when aborted. |

Each `WalkEntry` describes a single path at the time it was visited.
The filter receives the same entry the iterator would yield, after applying
the link policy. It never sees the starting directory. To select files while
still descending into directories, test `entry.type` inside the loop.

| Member | Type | Meaning |
| --- | --- | --- |
| `name` | `string` | Last component of the path. |
| `path` | `string` | Path relative to the context's `pwd`. Pass it directly to `read` or `write`. |
| `absolutePath` | `string` | Absolute path through the traversed tree, including any link names. |
| `type` | `EntryType` | One of `'file'`, `'directory'`, `'symlink'` or `'other'`, according to the link policy. |
| `depth` | `number` | Distance from the starting directory. Its children have depth 1. |
| `isFile()` | `boolean` | The entry is a regular file. |
| `isDirectory()` | `boolean` | The entry is a directory. |
| `isSymbolicLink()` | `boolean` | The entry is a link reported under `'preserve'`. |

For `src/lib/main.ts`, `fs.walk('src')` yields `src/lib/main.ts` and
`fs.at('src').walk()` yields `lib/main.ts`. Both report depth `2` and the
same `absolutePath`. Paths use the platform's separators. An entry outside
`pwd` can contain `..` or an absolute path on a different Windows drive.

```ts
import { createFs } from 'pwd-fs';

async function listSources() {
  const fs = createFs();
  await fs.write('src/lib/main.ts', 'export const value = 42;', { parents: true });
  for await (const entry of fs.walk('src')) {
    if (entry.type === 'file') console.log(entry.path); // src/lib/main.ts
  }

  const src = fs.sync.at('src');
  for (const entry of src.walk('.', { filter: entry => entry.name !== 'node_modules' })) {
    if (entry.type === 'file') console.log(entry.path); // lib/main.ts
  }
}

listSources().catch(console.error);
```

## `checkPortability`

`checkPortability(path?: string, options?: ScanOptions)`
→ `Promise<readonly PortabilityIssue[]>` or `readonly PortabilityIssue[]` with `sync`

Checks descendant names relative to the selected directory, defaulting
to `pwd`. It leaves the tree unchanged and skips excluded subtrees.
Each finding has a `path` and a `type`.

| Issue | Example |
| --- | --- |
| `case-collision` | `Logo.svg` and `logo.svg` in one directory. `conflictsWith` gives the first spelling. |
| `reserved-name` | Windows device names such as `NUL.txt` or `COM1`. |
| `invalid-character` | A Windows-reserved character or an ASCII control character. |
| `trailing-dot` or `trailing-space` | A name ending in a period or a space. |

```ts
import { createFs } from 'pwd-fs';

async function checkOutput() {
  const files = createFs();
  const issues = await files.checkPortability('.', { exclude: ['.git', 'node_modules'] });
  for (const issue of issues) console.log(issue.type, issue.path);
}

checkOutput().catch(console.error);
```

Case comparisons use JavaScript lowercase conversion. A clean report
covers these checks only. Exact case folding, Unicode normalization and
path length limits depend on the destination filesystem.

## Exclusion Patterns

Use forward slashes in patterns on all platforms. `walk`, `copyTo` and
`copyInto` test each path with `path.matchesGlob`. Matching a directory
skips its entire subtree. For example, `'**/node_modules'` excludes the
directory itself, while `'**/node_modules/**'` matches paths inside it.

| Operation | Base for `exclude` | Example that skips `src/lib/cache` |
| --- | --- | --- |
| `fs.glob('src/**/*.ts', options)` | `fs.pwd` | `'src/lib/cache'` |
| `fs.snapshot('src', options)` and other scans | Selected directory | `'lib/cache'` |
| `fs.walk('src', options)` | Starting directory | `'lib/cache'` |
| `fs.copyTo('src', 'dist', options)` | Source directory | `'lib/cache'` |
| `fs.copyInto('src', 'out', options)` | Source directory | `'lib/cache'` |

These bases affect matching only. `walk('src')` still yields `entry.path`
relative to `pwd`. Copy filters still receive absolute paths.

## Symbolic Link Policies

`SymlinkPolicy` controls links encountered by `copyInto`, `copyTo` and `walk`.

| Policy | Copy | Walk |
| --- | --- | --- |
| `'preserve'` (default) | Recreates the link with its stored target text. A relative target can resolve differently at the new location. | Reports a link without descending into it. |
| `'skip'` | Omits the link. A link at the source root skips the whole copy. | Omits the link and its descendants. |
| `'follow'` | Copies the target under the link's name. | Reports the target's type and descends into linked directories. |

A walk must start at a directory. A file or a preserved link at the starting
path raises `ENOTDIR`. With `'skip'` a starting link yields nothing.
Use `'follow'` to start from a link to a directory.

Following a link can take an operation outside `pwd`. A [restricted context](./contexts.md#restricted-contexts)
rejects a link that leads outside `root` when followed. A cycle in the current
chain of directories raises `ELOOP`. Independent links to the same directory
can each be visited. Following a dangling link normally raises `ENOENT`.

## Concurrency and Cancellation

`emptyDir` accepts `TraversalOptions` directly. `RemoveOptions`, `CopyOptions`,
`CopyToOptions`, `MoveOptions`, `ScanOptions`, `PermissionOptions` and
`ChownOptions` inherit those settings.

- `concurrency?: number` limits the number of active branches across the
  entire asynchronous operation. It defaults to `8` and must be a positive
  safe integer. Invalid values raise `RangeError`. Set it to `1` for serial
  traversal. The synchronous interface always runs serially.
- `signal?: AbortSignal` requests cancellation. Traversal checks the signal
  between operations. On failure, the asynchronous traversal stops scheduling
  branches and waits for active branches to settle before rejecting. Changes
  already made can remain on disk.

`createReadStream`, `createWriteStream`, `readLines`, `tail`, `tailJsonLines`,
`findUp`, `walk`, `watch` and `glob` accept `signal` without a concurrency setting.
[`watchChanges`](./watch.md#watchchanges) applies `concurrency` to each directory scan.
`read`, `readIfExists`, `readBuffer`, `openBlob`, `hash`, `equals`, `write`,
`writeJson`, `update`, `updateJson` and `withLock` also accept a signal.
A synchronous call can check a signal that has already been aborted, but
cannot process a timer while it blocks the event loop.
