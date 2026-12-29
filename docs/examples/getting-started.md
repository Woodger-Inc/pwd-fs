# Getting Started

## Choose a Working Directory

Create a context where you know the base directory. Pass it to functions
that work with files. The function below creates only its own output folder.

```ts
import { createFs, type FileSystem } from 'pwd-fs';

async function saveResult(output: FileSystem) {
  await output.mkdir();
  await output.write('message.txt', 'Hello from pwd-fs.\n');
  console.log(await output.read('message.txt'));
}

const project = createFs('./example-project');
const output = project.at('build');

saveResult(output).catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
```

The two contexts keep independent `pwd` values. `project.resolve('build')`
and `output.pwd` identify the same absolute path. `output.at('assets')`
derives another context without creating an `assets` directory.

## Understand the Path Boundary

Relative paths resolve beneath the working directory unless they use `..`
to leave it. Absolute paths are preserved.

```ts
import { createFs } from 'pwd-fs';

const project = createFs();
const src = project.at('src');
const manifest = project.resolve('package.json');

console.log(src.resolve('index.ts'));
console.log(src.resolve('../package.json') === manifest); // true
console.log(src.resolve(manifest) === manifest); // true
```

By default, the working directory does not constrain absolute paths,
parent traversal or symbolic links. To catch accidental access outside
the project, pass `{ restricted: true }` to `createFs()`. Then `src` can
still read `../package.json`, but `src.resolve('../../other')` throws
`ERR_FS_OUTSIDE_ROOT`. See [restricted contexts](../../readme.md#restricted-contexts)
for link handling and limits. Validate untrusted paths separately.

See the [context API](../../readme.md#directory-contexts) and
[path resolution tests](../../src/file-system.test.ts).
