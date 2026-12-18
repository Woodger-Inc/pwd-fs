# pwd-fs 4.0.0

**Requires Node.js 24.8.0 or later.** If you use 3.x, start with the
[migration guide](https://github.com/Woodger-Inc/pwd-fs/blob/ff32315772c632354dfd8c9c18628d196a513b4a/docs/migration-3-to-4.md).

Version 4.0 replaces the shared `pfs` instance with immutable directory
contexts. Use `createFs()` to capture the current working directory and
`at()` to work in a subdirectory without calling `process.chdir()`.

This example builds a sorted list of TypeScript files under `src/` and
updates `dist/files.json` only when the list changes.

```ts
import { createFs } from 'pwd-fs';

const project = createFs();
const src = project.at('src');
const files = src.sync.glob('**/*.ts', { type: 'file' });

const result = project.sync.writeJson('dist/files.json', files.sort(), {
  parents: true,
  atomic: true,
  ifChanged: true
});

console.log(result); // 'written' or 'unchanged'
```

## What's new

- Use `walk()` to inspect entries by `type` or `glob()` to find matching
  paths. Both support exclusions and report paths relative to the context.
- Pass a decoder to `readJson()` to validate data and infer its TypeScript
  type. Use `readJsonIfExists()` to handle missing files while keeping parse
  and permission errors visible.
- Enable atomic replacement, skip identical writes or create missing parent
  directories with `write()` and `writeJson()`.
- Create temporary directories with `createTempFs()` or `tempDir()` and
  clean them up automatically with `await using` or `using`.
- Set a concurrency limit for recursive operations and pass an
  `AbortSignal` to request cancellation.

## Breaking changes

| In 3.x | In 4.0 |
| --- | --- |
| Default export, `PoweredFileSystem` or `pfs` | Import `createFs` by name and call `createFs(path)` or `createFs()`. |
| `{ sync: true }` | Call the matching method on `fs.sync`. |
| `read(path, { encoding: null })` | Use `readBuffer(path)`. |
| `test(path)` | Use `exists(path)` for existence or `access(path, flag)` to check permissions. |
| `copy(src, dir)` | Use `copyInto(src, dir)` for an existing directory or `copyTo(src, dest)` for an exact path. |
| `append(path, data)` | Use `write(path, data, { flag: 'a' })`. |
| `write()` returning `void` | Expect a `WriteResult` of `'written'` or `'unchanged'`. |

### Changes to defaults

- **Symbolic links.** `stat()` follows links. Use `lstat()` to inspect the link
  itself. Copies preserve links by default. Pass `symlinks: 'follow'` to
  retain the 3.x copy behavior.
- **Recursion.** Pass `recursive: true` to remove a non-empty directory or
  apply `chmod()` or `chown()` to a directory tree.
- **Permissions.** New entries respect the process umask by default. Use
  `mode` when creating a file with `write()`. On POSIX, copies never grant
  more rwx bits than the source entry has.

## Fixes

- Copy operations reject overlapping paths with `ERR_FS_PATH_OVERLAP`,
  including overlaps through directory links.
- Traversal preserves full directory IDs to avoid false `ELOOP` errors.
- Recursive ownership changes preserve each entry's user or group ID
  when the caller omits it.

[API reference](https://github.com/Woodger-Inc/pwd-fs/blob/ff32315772c632354dfd8c9c18628d196a513b4a/readme.md#api-reference)
· [Full changelog](https://github.com/Woodger-Inc/pwd-fs/blob/ff32315772c632354dfd8c9c18628d196a513b4a/CHANGELOG.md#400---2026-12-18)
· [Compare with v3.5.10](https://github.com/Woodger-Inc/pwd-fs/compare/v3.5.10...ff32315772c632354dfd8c9c18628d196a513b4a)
