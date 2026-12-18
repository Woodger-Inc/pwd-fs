import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { createFs } from '../index';
import { createTmpDir, removeFixtureTree } from '../test-utils';

describe('JSON files', () => {
  it('supports UTF-8 and optional indentation in both interfaces', async (t) => {
    const files = createFs(createTmpDir());
    t.after(() => removeFixtureTree(files.pwd));
    const value = { name: 'файл', count: 3, valid: true };

    await files.writeJson('data.json', value, { spaces: 2, atomic: true });
    assert.strictEqual(files.sync.read('data.json'), JSON.stringify(value, null, 2));
    assert.deepStrictEqual(files.sync.readJson('data.json'), value);
    files.sync.writeJson('data.json', [null, 1], { atomic: true });
    assert.strictEqual(await files.read('data.json'), '[null,1]');
    assert.deepStrictEqual(await files.readJson('data.json'), [null, 1]);
  });

  it('propagates filesystem and parse errors', async (t) => {
    const files = createFs(createTmpDir());
    t.after(() => removeFixtureTree(files.pwd));
    await assert.rejects(files.readJson('missing'), { code: 'ENOENT' });
    files.sync.write('bad.json', '{');
    await assert.rejects(files.readJson('bad.json'), SyntaxError);
    assert.throws(() => files.sync.readJson('bad.json'), SyntaxError);
  });

  it('serializes before opening the destination', async (t) => {
    const files = createFs(createTmpDir());
    t.after(() => removeFixtureTree(files.pwd));
    files.sync.writeJson('data.json', true);
    await assert.rejects(files.writeJson('data.json', undefined), TypeError);
    await assert.rejects(files.writeJson('data.json', 42, { spaces: -1 }), RangeError);
    assert.throws(() => files.sync.writeJson('data.json', 1n), TypeError);
    assert.strictEqual(await files.readJson('data.json'), true);
  });
});
