import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withRetry } from '../src/camera/retry.js';

test('withRetry tries again after an error', async () => {
  let calls = 0;
  const action = async () => {
    if (++calls < 2) throw new Error('failure');
    return 'ok';
  };
  assert.equal(await withRetry(action, { attempts: 2, retryDelayMs: 1 }), 'ok');
  assert.equal(calls, 2);
});

test('withRetry passes on the last error when attempts run out', async () => {
  const action = async () => {
    throw new Error('failure');
  };
  await assert.rejects(withRetry(action, { attempts: 2, retryDelayMs: 1 }), /failure/);
});
