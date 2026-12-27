// Cold-start gate (2026-12-27): while PostgreSQL hydration is still
// loading every table, API requests must answer fast with a clear
// warming error instead of hanging until client timeouts, and the
// underlying hydration must keep running (not be cancelled).
import assert from 'node:assert';
import {
  awaitWithGateTimeout,
  CloudSqlWarmingError,
} from '../src/server/cloudSqlPersistence.ts';

// Fast promise passes through untouched.
const fast = await awaitWithGateTimeout(Promise.resolve(42), 1000);
assert.equal(fast, 42);

// Slow hydration: gate rejects quickly with the warming error...
let hydrationFinished = false;
const slow = new Promise<string>((resolve) =>
  setTimeout(() => {
    hydrationFinished = true;
    resolve('hydrated');
  }, 300)
);
const started = Date.now();
await assert.rejects(
  () => awaitWithGateTimeout(slow, 50),
  (err: unknown) => err instanceof CloudSqlWarmingError && err.retryAfterSeconds === 5
);
assert.ok(Date.now() - started < 200, 'gate must not hang on slow hydration');

// ...and the underlying work still completes afterwards.
assert.equal(await slow, 'hydrated');
assert.equal(hydrationFinished, true);

// Real errors pass through, not masked as warming.
await assert.rejects(
  () => awaitWithGateTimeout(Promise.reject(new Error('boom')), 1000),
  /boom/
);

console.log('cold-start-gate: all assertions passed');
