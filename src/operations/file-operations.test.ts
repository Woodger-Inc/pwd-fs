import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { createTempFs } from '../index';
import { fileSystemCases } from '../test-utils';

describe('File operations and project discovery', () => {
  it('resolves both hard link endpoints, length and timestamps in a derived context', async () => {
    await using root = await createTempFs();
    for (const { api, files, assertError } of fileSystemCases(root)) {
      const dir = files.at(api);
      await dir.mkdir();
      await dir.write('original', 'hello');
      await dir.link('original', 'alias');
      await assertError(() => dir.link('original', 'alias'), { code: 'EEXIST' });
      await dir.truncate('alias', 2);
      assert.strictEqual(await dir.read('original'), 'he');
      await dir.utimes('alias', new Date(1700000000000), 1700000100);
      assert.strictEqual((await dir.stat('original')).mtimeMs, 1700000100000);
      assert.strictEqual((await dir.statfs()).bsize, (await dir.statfs('alias')).bsize);
      await assertError(() => dir.statfs('missing'), { code: 'ENOENT' });
      await dir.truncate('original');
      assert.strictEqual(await dir.read('alias'), '');
    }
  });

  it('selects the nearest match of the requested type and includes the final ancestor', async () => {
    await using root = await createTempFs();
    root.sync.mkdir('one/two');
    root.sync.mkdir('marker');
    root.sync.write('one/marker', '');
    for (const { files, assertError } of fileSystemCases(root.at('one/two'))) {
      assert.strictEqual(await files.findUp('marker'), root.resolve('one/marker'));
      const type = 'directory';
      assert.strictEqual(await files.findUp('marker', { type, stopAt: root.pwd }), root.resolve('marker'));
      assert.strictEqual(await files.findUp('marker', { type, stopAt: '..' }), undefined);
      await assertError(() => files.findUp('marker', { signal: AbortSignal.abort() }), { name: 'AbortError' });
      await assertError(() => files.findUp('marker', { stopAt: 'child' }), { name: 'RangeError' });
      await assertError(() => files.findUp('../marker'), { name: 'TypeError' });
    }
  });
});
