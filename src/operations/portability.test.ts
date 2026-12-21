import { strict as assert } from 'node:assert';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createTempFs } from '../index';
import { checkNames } from './portability';

describe('FileSystem.checkPortability', () => {
  it('diagnoses Windows device names, punctuation and collisions on every host', () => {
    const names = [
      'A', 'a', 'aux.txt', 'COM¹', 'lpt9.backup.tar', 'COM10', 'report.', 'space ', 'a|b',
      '.env', 'CONTROL\t', 'CONSOLE', 'auxiliary', path.join('more', 'a')
    ];
    assert.deepStrictEqual(checkNames(names.map(path => ({ path }))), [
      { path: 'a', type: 'case-collision', conflictsWith: 'A' },
      { path: 'aux.txt', type: 'reserved-name' },
      { path: 'COM¹', type: 'reserved-name' },
      { path: 'lpt9.backup.tar', type: 'reserved-name' },
      { path: 'report.', type: 'trailing-dot' },
      { path: 'space ', type: 'trailing-space' },
      { path: 'a|b', type: 'invalid-character' },
      { path: 'CONTROL\t', type: 'invalid-character' }
    ]);
  });

  it('keeps paths relative to the requested tree and respects exclusions and links', async () => {
    await using root = await createTempFs();
    root.sync.mkdir('data/out');
    root.sync.symlink('data', 'data/loop');
    if (process.platform !== 'win32') {
      root.sync.write('data/out/NUL.txt', 'x');
      assert.deepStrictEqual(await root.checkPortability('data'), [{
        path: path.join('out', 'NUL.txt'), type: 'reserved-name'
      }]);
    }
    const options = { exclude: ['out'] };
    assert.deepStrictEqual(await root.checkPortability('data', options), []);
    assert.deepStrictEqual(root.sync.checkPortability('data', options), []);
    await assert.rejects(root.checkPortability('.', { signal: AbortSignal.abort() }), { name: 'AbortError' });
    assert.throws(() => root.sync.checkPortability('missing'), { code: 'ENOENT' });
  });
});
