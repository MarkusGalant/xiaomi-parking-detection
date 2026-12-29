import { setTimeout as sleep } from 'node:timers/promises';

/**
 * Runs an action, repeating it after an error.
 * @template T
 * @param {() => Promise<T>} action
 * @param {{attempts: number, retryDelayMs: number, signal?: AbortSignal}} options
 * @returns {Promise<T>}
 */
export async function withRetry(action, { attempts, retryDelayMs, signal }) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await action();
    } catch (error) {
      if (attempt >= attempts || signal?.aborted) throw error;
      await sleep(retryDelayMs, undefined, { signal });
    }
  }
}
