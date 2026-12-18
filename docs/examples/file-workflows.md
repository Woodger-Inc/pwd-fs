# File Workflows

## Generate Files Without Rewriting Unchanged Output

Walk from the source context so that each `entry.path` also works in the
output context. Returning `false` for a directory skips all its descendants.

```ts
import { createFs } from 'pwd-fs';

const project = createFs('./example-project');
const src = project.at('src');
const dist = project.at('dist');

async function generate() {
  for await (const entry of src.walk('.', { filter: entry => entry.name !== 'drafts' })) {
    if (entry.type !== 'file' || !entry.name.endsWith('.txt')) continue;
    const text = await src.read(entry.path);
    const result = await dist.write(entry.path, text.toUpperCase(), {
      parents: true,
      ifChanged: true,
      atomic: true
    });
    console.log(entry.path, result);
  }
}

async function build() {
  await src.write('pages/intro.txt', 'Welcome', { parents: true });
  await generate(); // pages/intro.txt written on the first run
  await generate(); // pages/intro.txt unchanged
}

build().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
```

The result is `dist/pages/intro.txt`. Walking `project.walk('src')` instead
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
  await src.write('version.txt', '1.0');
  await out.mkdir();

  await src.copyInto('version.txt', out, { overwrite: true });
  await src.copyTo('assets', out.resolve('static'), {
    overwrite: true,
    symlinks: 'skip',
    filter: source => !source.endsWith('.tmp')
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

See the [copy API](../../readme.md#directories-and-copies),
[walk options](../../readme.md#traversal) and
[copy behavior tests](../../src/operations/copy.test.ts).
