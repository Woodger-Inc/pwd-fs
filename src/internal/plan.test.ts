import { strict as assert } from 'node:assert';
import { it } from 'node:test';
import { createMemoryFs } from '../index';

it('reserves each plan before another caller can start applying it', async () => {
  const files = createMemoryFs({ 'src/a': 'data', 'src/b': 'data' });
  const plans = [
    await files.at('src').planChanges('../dist'),
    await files.batch(batch => batch.write('result', 'done')),
    await files.planDeduplication('src', { strategy: 'hardlink' })
  ];
  for (const plan of plans) {
    const [result] = await Promise.all([
      plan.apply(),
      assert.rejects(plan.apply(), { code: 'ERR_FS_STALE_PLAN' })
    ]);
    assert.deepStrictEqual(result.applied, plan.changes);
  }
});
