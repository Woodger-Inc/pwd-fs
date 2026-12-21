# pwd-fs 4.3.0

Version 4.3 brings directory comparison, incremental synchronization and
cross-filesystem moves to `pwd-fs`. It also completes the streaming workflow
introduced in 4.2. The minimum Node.js version remains **24.8.0**.

## Preview a deployment

A build script can check filenames, review what would change and publish
only changed files. By default, destination-only files stay in place.

```text
     Source tree             Destination tree
          |                         |
          +------------+------------+
                       |
                 planChanges()
                       |
                Inspect changes
                       |
                  plan.apply()
                       |
              Verify the result
```

```ts
import { createTempFs } from 'pwd-fs';

async function deploy() {
  await using project = await createTempFs();
  const source = project.at('build');
  const target = project.at('site');
  await source.mkdir();
  await source.write('index.html', '<h1>Hello</h1>');

  const issues = await source.checkPortability();
  if (issues.length) throw new Error(JSON.stringify(issues));

  const expected = await source.manifest();
  const plan = await source.planChanges(target);
  console.log(plan.changes.map(change => change.path)); // ['.', 'index.html']
  await plan.apply();

  console.log((await target.verify(expected)).valid); // true
  console.log((await source.syncTo(target)).applied.length); // 0
}

deploy().catch(console.error);
```

## What's new

- `snapshot()` and `diff()` compare directory trees. Optional content hashes
  catch edits even when size and modification time stay the same. `manifest()`
  and `verify()` support reproducible SHA-256 listings across build directories.
- `planChanges()` returns a one-use preview. `syncTo()` applies changes
  immediately. Both preserve excluded entries. Removing destination-only
  entries and replacing a different entry type require `prune: true`.
- `move()` handles `EXDEV` by staging a copy beside the destination. It
  publishes the copy before deleting source entries. `rename()` retains
  its existing native behavior.
- `watch()` reports context-relative changes. It requests a rescan when
  the queue overflows or a filename is missing or ambiguous, including
  when the watched directory and a child share a name.
- `checkPortability()` identifies case collisions and Windows filename
  issues on every platform.
- `findUp()` locates project markers. `link()`, `truncate()`, `utimes()`
  and `statfs()` cover hard links, file length, timestamps and capacity.
- `open()` returns a native file handle. `createWriteStream()` provides
  direct output for Node.js pipelines. `tempFile()` supports automatic
  cleanup on scope exit.
- Async `write()` accepts `ifChanged: true` for atomic streaming writes.
  It consumes the source once, compares the staged output in blocks and
  leaves identical files untouched. Allow disk space for the full output.

## Upgrading from 4.2

Existing factory calls and single-chunk writes keep their behavior.
Streaming writes with `ifChanged: true` still require `atomic: true`.
If you implement or mock `FileSystem` or `FileSystemSync`, add the new
methods above. Only `FileSystem` needs `open()`, `createWriteStream()`
and `watch()`. The synchronous view remains available through `fs.sync`.

Cross-filesystem moves and directory synchronization can finish partially.
On `ERR_FS_MOVE_INCOMPLETE` the destination is already published. Inspect
the source before retrying. On `ERR_FS_SYNC_INCOMPLETE` inspect `applied`
and `cause`, then create a fresh preview.

[API reference](https://github.com/Woodger-Inc/pwd-fs/blob/04a92e59021fe5250a3e804bde1ad4aab48b7ddb/readme.md#api-reference)
· [Full changelog](https://github.com/Woodger-Inc/pwd-fs/blob/04a92e59021fe5250a3e804bde1ad4aab48b7ddb/CHANGELOG.md#430---2026-12-21)
· [Compare with v4.2.0](https://github.com/Woodger-Inc/pwd-fs/compare/v4.2.0...04a92e59021fe5250a3e804bde1ad4aab48b7ddb)
