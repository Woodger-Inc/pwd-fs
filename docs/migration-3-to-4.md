# Migrating from 3.x to 4.0

Version 4.0 requires Node.js 20 or later. Import `createFs` from `pwd-fs`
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
| `write` with `umask` | Use `mode` on creation or `chmod` to explicitly change permissions |
| Recursive `chmod` or `chown` | Set `recursive: true` and choose the link policy explicitly |
| `PoweredFileSystem.bitmask(mode)` | Named export `bitmask(mode)` |

See the [API reference](../readme.md#api-reference) for signatures, options
and examples.
