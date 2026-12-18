# File Workflows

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
    if (entry.isFile()) names.push(entry.name);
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
The output directory must exist before either call. A copy with `overwrite`
replaces an existing target tree, including entries missing from the source.

To clear just the generated assets, use `await out.emptyDir('static')`.
Use `await out.remove('static')` to remove the directory as well.

See the [copy API](../../readme.md#directories-and-copies),
[walk options](../../readme.md#traversal) and
[copy behavior tests](../../src/operations/copy.test.ts).
