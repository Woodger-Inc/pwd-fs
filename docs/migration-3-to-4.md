# Migrating from 3.x to 4.0

Version 4.0 requires Node.js 24.8.0 or later. Import `createFs` from `pwd-fs`
and use `const fs = createFs()` for the current working directory or
`const fs = createFs(path)` for a specific directory.

| 3.x | 4.0 |
| --- | --- |
| `new PoweredFileSystem(path)` or the default class export | `createFs(path)` |
| Imported `pfs` singleton | Create a context with `createFs()` |
| `pfs.read(path, { sync: true })` | `fs.sync.read(path)` |
| `pfs.read(path, { encoding: null })` | `fs.readBuffer(path)` |
| `pfs.test(path)` | `fs.exists(path)`, with errors other than `ENOENT` preserved |
| `pfs.test(path, { flag: 'r' })` | `fs.access(path, 'r')`, which rejects on failure |
| `pfs.stat(path)` | `fs.lstat(path)` for the original link behavior |
| `pfs.copy(src, dir)` | `fs.copyInto(src, dir, { symlinks: 'follow' })` for the original link behavior |
| `pfs.append(path, data)` | `fs.write(path, data, { flag: 'a' })` |
| `pfs.remove(path)` on a non-empty directory | `fs.remove(path, { recursive: true })` |
| `write` with `umask` | Use `mode` on creation or `chmod` to explicitly change permissions |
| `mkdir` or copy with an implicit zero mask | The OS now applies its creation mask by default. Pass `umask: 0o000` to explicitly request an unmasked mode on POSIX. |
| Recursive `chmod` or `chown` | Set `recursive: true` and choose the link policy explicitly |
| `PoweredFileSystem.bitmask(mode)` | Named export `bitmask(mode)` |

`write` now returns a `WriteResult`. If a wrapper promises `void`, await the
write without returning its value. With `ifChanged: true`, an identical
file returns `'unchanged'`. Any successful write returns `'written'`.

On POSIX, `copyInto` and `copyTo` use each source file or directory's rwx
bits as the upper bound. A `0o600` file remains private and scripts can
keep their execute bits. An explicit `umask` only clears source bits.
Use `chmod` for deliberate permission changes after copying. See
[creation permissions](./reference/directories.md#creation-permissions).

`remove` protects the context directory, its ancestors and filesystem roots.
Use `fs.emptyDir('.')` to clear the context's contents. To delete the entire
directory, call `remove` from a parent context and name the directory
explicitly. Set `force: true` to tolerate a missing path.

See the [API reference](./reference/index.md) for signatures, options
and examples.
