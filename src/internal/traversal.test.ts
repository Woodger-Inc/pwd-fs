import { strict as assert } from 'node:assert';
import { EventEmitter, once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { nodeAdapter } from '../adapters/node';
import { createTmpDir, removeFixtureTree } from '../test-utils';
import { traverse, traverseSync } from './traversal';

describe('traverse', () => {
  it('continues past entries that disappear during forced removal', async (t) => {
    const root = createTmpDir();
    t.after(() => removeFixtureTree(root));

    for (const visit of [traverse, traverseSync]) {
      const visited: string[] = [];

      for (const name of ['a', 'b', 'c']) fs.writeFileSync(path.join(root, name), '');
      await visit(nodeAdapter, root, { concurrency: 1 }, {
        ignoreMissing: true,
        includeChild(file) {
          visited.push(file);
          fs.unlinkSync(file);
          return true;
        }
      });

      assert.strictEqual(visited.length, 3);
    }
  });

  it('bounds concurrent work across nested directories', async (t) => {
    const root = createTmpDir();
    t.after(() => removeFixtureTree(root));

    for (const parent of ['a', 'b', 'c']) {
      fs.mkdirSync(path.join(root, parent));

      for (let i = 0; i < 10; i++) fs.writeFileSync(path.join(root, parent, String(i)), '');
    }

    let active = 0;
    let peak = 0;
    let files = 0;
    await traverse(nodeAdapter, root, { concurrency: 2 }, {
      async enter({ stats }) {
        if (!stats.isFile()) return;
        files++;
        peak = Math.max(peak, ++active);
        await setImmediate();
        active--;
      }
    });

    assert.strictEqual(files, 30);
    assert(peak <= 2);
  });

  it('drains active work and stops scheduling on failure', { timeout: 5000 }, async (t) => {
    const root = createTmpDir();
    t.after(() => removeFixtureTree(root));

    for (const name of ['a', 'b', 'c', 'd']) fs.writeFileSync(path.join(root, name), '');

    let started = 0;
    let finished = 0;
    const failure = new Error('failed');
    const events = new EventEmitter();
    const pending = traverse(nodeAdapter, root, { concurrency: 2 }, {
      async enter({ stats }) {
        if (!stats.isFile()) return;
        if (++started === 1) {
          await once(events, 'started');
          throw failure;
        }
        events.emit('started');
        await setImmediate();
        finished++;
      }
    });

    await assert.rejects(pending, error => error === failure);
    assert.strictEqual(started, 2);
    assert.strictEqual(finished, 1);
  });

  it('validates the concurrency limit before traversal', async () => {
    for (const concurrency of [0, -1, 0.5, NaN]) {
      await assert.rejects(traverse(nodeAdapter, '.', { concurrency }, {}), RangeError);
    }
  });
});
