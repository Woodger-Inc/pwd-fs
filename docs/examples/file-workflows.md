# File Workflows

## Generate Files Without Rewriting Unchanged Output

Search from the source context so each matching path also works in the
output context. Only regular text files outside `drafts` are generated.

```ts
import { createFs } from 'pwd-fs';

const project = createFs('./example-project');
const src = project.at('src');
const dist = project.at('dist');

async function generate() {
  for await (const path of src.glob('**/*.txt', { type: 'file', exclude: ['**/drafts'] })) {
    const text = await src.read(path);
    const result = await dist.write(path, text.toUpperCase(), {
      parents: true,
      ifChanged: true,
      atomic: true
    });
    console.log(path, result);
  }
}

async function build() {
  await src.write('pages/intro.txt', 'Welcome', { parents: true });
  await src.write('drafts/notes.txt', 'Draft', { parents: true });
  await generate(); // pages/intro.txt written on the first run
  await generate(); // pages/intro.txt unchanged
}

build().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
```

The result is `dist/pages/intro.txt`. Searching with `project.glob('src/**/*.txt')`
would include the `src` prefix in each relative path.

## Copy Assets and Build a Manifest

This example prepares a directory tree, copies one file under its original
name and copies a directory under a new name. Both copies explicitly allow
replacement so the example can run more than once.

```ts
import { createFs } from 'pwd-fs';

const workspace = createFs('./example-workspace');
const src = workspace.at('source');
const out = workspace.at('output');

async function build() {
  await src.mkdir('assets');
  await src.write('assets/logo.txt', 'Logo');
  await src.write('assets/draft.tmp', 'Draft');
  await src.write('version.txt', '1.0');
  await out.mkdir();

  await src.copyInto('version.txt', out, { overwrite: true });
  await src.copyTo('assets', out.resolve('static'), {
    overwrite: true,
    symlinks: 'skip',
    exclude: ['**/*.tmp']
  });

  const names: string[] = [];
  for await (const entry of out.walk('static')) {
    if (entry.type === 'file') names.push(entry.name);
  }

  await out.writeJson('manifest.json', names, { spaces: 2, atomic: true });
  console.log(await out.readJson('manifest.json')); // ['logo.txt']
  await out.write('events.log', 'built\n', { flag: 'a' });
}

build().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
```

`copyInto` writes `output/version.txt`. `copyTo` writes `output/static/logo.txt`.
`copyInto` requires an existing output directory. For `copyTo` alone,
`parents: true` can create missing parents. A copy with `overwrite`
replaces an existing target tree, including entries missing from the source.

To clear just the generated assets, use `await out.emptyDir('static')`.
Use `await out.remove('static', { recursive: true })` to remove the whole tree.

## Stage a File in a Temporary Directory

Use `tempDir` to stage output under an existing project directory.
Only the file copied to `dist` survives the end of the block.

```ts
import { createFs } from 'pwd-fs';

async function stage() {
  const project = createFs('./example-project');
  const dist = project.at('dist');
  await dist.mkdir();
  {
    await using scratch = await project.tempDir('build-');
    await scratch.writeJson('manifest.json', { version: 1 });
    await scratch.copyInto('manifest.json', dist, { overwrite: true });
  }
  console.log(await dist.readJson('manifest.json')); // { version: 1 }
}

stage().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
```

See [temporary contexts](../../readme.md#tempdir), the [copy API](../../readme.md#directories-and-copies),
[walk options](../../readme.md#traversal) and
[copy behavior tests](../../src/operations/copy.test.ts).
