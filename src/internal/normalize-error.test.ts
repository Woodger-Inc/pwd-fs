import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { runInNewContext } from 'node:vm';
import { normalizeError } from './normalize-error';

describe('normalizeError', () => {
  it('preserves Error instances', () => {
    const reason = new TypeError('fixture failure');

    assert.strictEqual(normalizeError(reason), reason);
  });

  it('preserves errors from another JavaScript context', () => {
    const reason: unknown = runInNewContext(
      'Object.assign(new Error("missing"), { code: "ENOENT" })'
    );

    assert.strictEqual(normalizeError(reason), reason);
  });

  it('converts a non-Error reason to Error', () => {
    const error = normalizeError('fixture failure');

    assert.ok(error instanceof Error);
    assert.strictEqual(error.message, 'fixture failure');
  });

  it('returns an error for a reason without a string representation', () => {
    assert.ok(normalizeError(Object.create(null)) instanceof Error);
  });
});
