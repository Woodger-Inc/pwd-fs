# Powered File System

[![npm version](https://img.shields.io/npm/v/pwd-fs.svg?logo=npm&logoColor=white&color=CB3837)](https://www.npmjs.com/package/pwd-fs)
[![Node.js version](https://img.shields.io/node/v/pwd-fs.svg?logo=nodedotjs&logoColor=white&color=339933)](https://www.npmjs.com/package/pwd-fs)
[![TypeScript types](https://img.shields.io/npm/types/pwd-fs.svg?logo=typescript&logoColor=white&color=3178C6)](https://www.npmjs.com/package/pwd-fs)
[![CI on develop](https://img.shields.io/github/actions/workflow/status/Woodger-Inc/pwd-fs/ci.yml.svg?branch=develop&label=CI&logo=githubactions&logoColor=white)](https://github.com/Woodger-Inc/pwd-fs/actions/workflows/ci.yml?query=branch%3Adevelop)

[`pwd-fs`](https://woodger.org/pwd-fs) is a cross-platform filesystem library
for Node.js. Each part of your application can use its own working directory
without calling `process.chdir()`. Use relative paths to find files, copy
directory trees and manage permissions.

## Installation

`pwd-fs` requires Node.js 24.8.0 or later. For upgrades, see the
[3.x to 4.0 migration guide](https://github.com/Woodger-Inc/pwd-fs/blob/main/docs/migration-3-to-4.md).

```bash
npm install pwd-fs
```

## Quick Start

Save this example as `src/main.ts` in a TypeScript project that compiles to `dist/`.

```ts
import { createFs } from 'pwd-fs';

const project = createFs('./project');
const src = project.at('src');
const dist = project.at('dist');

async function build() {
  await src.mkdir();
  await dist.mkdir();
  await src.write('hello.txt', 'Hello world');
  await src.copyInto('hello.txt', dist, { overwrite: true });

  console.log(await dist.read('hello.txt'));
}

build().catch(console.error);
```

Build the project and run the example from the project root.

```console
$ node dist/main.js
Hello world
```

## Architecture

Each directory context resolves relative paths against its own `pwd`.
In the [Quick Start](#quick-start), `copyInto` reads `hello.txt` from
`src.pwd` and writes a copy with the same name in `dist.pwd`.

```text
                 +-------------------------------+
                 | FileSystem and FileSystemSync |
                 +---------------+---------------+
                                 v
                    Path resolution and checks
                                 |
         +-----------------------+-----------------------+
         v                       v                       v
Reading and writing    Traversal and search     Copying and removal
         |                       |                       |
         +-----------------------+-----------------------+
                                 v
                       Filesystem adapter
                                 |
                 +---------------+---------------+
                 v                               v
           Node.js adapter                Memory adapter
       node:fs + node:fs/promises         Private memfs volume
       createFs(), createTempFs()         createMemoryFs()
```

The factory selects the storage. Both interfaces share the same path
checks, traversal, atomic replacement and synchronization code.
Use [`createMemoryFs()`](https://woodger.org/pwd-fs/reference/contexts#creatememoryfs)
to run application code against an isolated set of files in a test.

## Documentation

- [Getting started](https://woodger.org/pwd-fs/guide) covers installation,
  directory contexts and path resolution.
- [Examples](https://woodger.org/pwd-fs/examples) show how to process streams,
  synchronize directories and test in memory. Run them in an empty working
  directory because they can create and replace files.
- [API reference](https://woodger.org/pwd-fs/reference) lists methods,
  options and return types for both interfaces.
- [Platform guarantees](https://woodger.org/pwd-fs/guide/platforms) explain
  how permissions, symbolic links and atomic writes vary by filesystem.

On GitHub, browse the [full reference with diagrams](https://github.com/Woodger-Inc/pwd-fs/blob/main/docs/reference/index.md)
and [standards](https://github.com/Woodger-Inc/pwd-fs/blob/main/docs/standards.md)
alongside the source code.

[Changelog](CHANGELOG.md) · [Roadmap](https://github.com/Woodger-Inc/pwd-fs/blob/main/docs/roadmap.md) ·
[Development policies](https://woodger.org/development)

## Cross-platform testing

The [CI workflow](https://github.com/Woodger-Inc/pwd-fs/blob/main/.github/workflows/ci.yml)
builds the package and runs the linter and test suite on each platform.

| Node.js | ![][linux-logo]<br><sub>Linux</sub> | ![][macos-logo]<br><sub>macOS</sub> | ![][windows-logo]<br><sub>Windows</sub> |
| --- | :---: | :---: | :---: |
| 24.8.0 | ✓ | ✓ | ✓ |
| Latest 24.x | ✓ | ✓ | ✓ |

[linux-logo]: https://cdn.jsdelivr.net/gh/Woodger-Inc/pwd-fs@61cfe7252f3f939fcdb9c0f185d81d05a8e99be1/docs/assets/linux.svg
[macos-logo]: https://cdn.jsdelivr.net/gh/Woodger-Inc/pwd-fs@61cfe7252f3f939fcdb9c0f185d81d05a8e99be1/docs/assets/macos.svg
[windows-logo]: https://cdn.jsdelivr.net/gh/Woodger-Inc/pwd-fs@61cfe7252f3f939fcdb9c0f185d81d05a8e99be1/docs/assets/windows.svg

For example, `fs.glob('src/**/*.ts')` accepts the same pattern on all
three platforms and returns paths with native separators.

## License

Licensed under the [MIT License](LICENSE).
