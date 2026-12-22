# pwd-fs 4.3.1

Run filesystem code against an isolated set of files with `createMemoryFs()`.
Use `batch()` to preview related operations in order and decide whether to
apply them. Both features work with the async and synchronous APIs.

## Upgrading from 4.3.0

- Node.js **24.8.0** remains the minimum. Existing `createFs()` and
  `createTempFs()` calls continue to use the host filesystem.
- **TypeScript compatibility** — custom implementations and mocks of
  `FileSystem` and `FileSystemSync` must now provide `batch()`. The async
  method returns `Promise<BatchPlan>`. The sync method returns `BatchPlanSync`.
- The package now installs `memfs` as a runtime dependency. Each call
  to `createMemoryFs()` creates a private volume.

## Preview a build in memory

This example prepares a site and a backup. The final copy sees both files
created earlier in the batch. The caller can inspect the preview before
anything appears in the output directory.

```text
       createMemoryFs()
              |
              v
         files.batch()
              |
              v
         plan.changes ----> Stop here to keep the original files
              |
              v
          plan.apply()
              |
              v
        result.applied
```

```ts
import { createMemoryFs } from 'pwd-fs';

async function build() {
  const files = createMemoryFs({ 'src/index.html': '<h1>Hello</h1>' });

  const plan = await files.batch(b => {
    b.mkdir('dist');
    b.copyTo('src/index.html', 'dist/index.html');
    b.writeJson('dist/build.json', { version: 1 });
    b.copyTo('dist', 'backup');
  });

  console.table(plan.changes);
  console.log(await files.exists('dist')); // false

  const result = await plan.apply();
  console.log(result.applied.length); // 4
  console.log(await files.equals('dist/index.html', 'backup/index.html')); // true
}

build().catch(console.error);
```

## Storage and failure handling

- Seed a memory volume with strings, byte arrays or `null` for directories.
  Derived contexts and `files.sync` share the same files. Native `open()`
  requires an OS file handle and raises `ENOTSUP` in memory.
- `copyInto()`, `planChanges()` and `syncTo()` raise `EXDEV` across separate
  memory volumes or between memory and disk.
- Call `apply()` once. If inputs changed before application or the plan
  was already used, create a new preview after `ERR_FS_STALE_PLAN`.
- Batch writes use atomic replacement. A later failure leaves earlier
  changes in place. On `ERR_FS_BATCH_INCOMPLETE`, inspect `applied`,
  `failed` and `cause` before deciding which steps to retry.

[Memory filesystems](https://github.com/Woodger-Inc/pwd-fs/blob/c5fdc3f6cefd435ec9b52fdad27315fe7b14ce8f/readme.md#creatememoryfs)
· [Batch operations](https://github.com/Woodger-Inc/pwd-fs/blob/c5fdc3f6cefd435ec9b52fdad27315fe7b14ce8f/readme.md#batch)
· [Release notes](https://github.com/Woodger-Inc/pwd-fs/blob/c5fdc3f6cefd435ec9b52fdad27315fe7b14ce8f/CHANGELOG.md#431---2026-12-22)
· [Compare with v4.3.0](https://github.com/Woodger-Inc/pwd-fs/compare/v4.3.0...c5fdc3f6cefd435ec9b52fdad27315fe7b14ce8f)
