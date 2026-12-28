import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { RateLimiterMemory, RateLimiterRedis } from 'rate-limiter-flexible';
import { memoryStorage } from '../src/adapters/memory.js';
import { fromRateLimiterFlexible } from '../src/adapters/rate-limiter-flexible.js';
import { next } from './visitors.js';
import type { FlexibleLimiter } from '../src/adapters/rate-limiter-flexible.js';
import { createGuard } from '../src/index.js';
import type { GuardEvent } from '../src/index.js';
import { redisUrl } from './redis-url.js';

const make = (limiter: FlexibleLimiter) => {
  const events: GuardEvent[] = [];
  const guard = createGuard({
    storage: memoryStorage(),
    secret: 'x'.repeat(32),
    strategies: {
      open: {
        level: 'open',
        limits: [{ per: 'ip', limiter: fromRateLimiterFlexible({ limiter }) }],
      },
    },
    onEvent: ({ event }) => void (event.step || events.push(event)),
  });
  const go = () =>
    guard.request({
      intent: { action: 'open', resource: 'order', subject: 'r' },
      signals: { ip: '1' },
    });
  return { go, events };
};
const backends: [string, () => FlexibleLimiter][] = [
  ['memory', () => new RateLimiterMemory({ points: 5, duration: 60 })],
];
if (redisUrl) {
  const storeClient = new Redis(redisUrl);
  after(() => storeClient.disconnect());
  backends.push([
    'redis',
    () => new RateLimiterRedis({ storeClient, points: 5, duration: 60, keyPrefix: randomUUID() }),
  ]);
}

describe('rate-limiter-flexible as a limit', () => {
  for (const [name, open] of backends) {
    it(`${name}: enforces its limit in parallel`, async () => {
      const { go, events } = make(open());
      const results = await Promise.all(Array.from({ length: 30 }, go));
      assert.equal(results.filter((r) => r.allowed).length, 5);
      const failed = results.find((r) => !r.allowed)!;
      assert.equal(next(failed), 'wait');
      assert.ok(
        failed.retryAfter !== undefined && failed.retryAfter > 50 && failed.retryAfter <= 60,
      );
      assert.equal(events.filter((e) => e.detail === 'external_limit').length, 25);
    });
  }

  it('can escalate', async () => {
    const limiter = fromRateLimiterFlexible({
      limiter: new RateLimiterMemory({ points: 1, duration: 60 }),
    });
    const guard = createGuard({
      storage: memoryStorage(),
      secret: 'x'.repeat(32),
      strategies: {
        open: {
          level: 'open',
          limits: [{ per: 'ip', limiter, onHit: 'escalate' }],
          escalation: { ip: { steps: ['block 1h'] } },
        },
      },
    });
    const go = () =>
      guard.request({
        intent: { action: 'open', resource: 'order', subject: 'r' },
        signals: { ip: '1' },
      });
    await go();
    assert.equal((await go()).retryAfter, 3600);
  });

  it('treats a store failure as an error, not as over the limit', async () => {
    const { go, events } = make({
      consume: async () => {
        throw new Error('down');
      },
    });
    assert.deepEqual(await go(), { allowed: false });
    assert.equal(events[0]!.outcome, 'error');
  });

  it('has an id that says what it counts and allows, so any server knows it again', () => {
    const identify = (points: number, keyPrefix = 'ip') =>
      fromRateLimiterFlexible({
        limiter: new RateLimiterMemory({ points, duration: 60, keyPrefix }),
      }).id;
    assert.equal(typeof identify(5), 'string');
    assert.equal(identify(5), identify(5));
    assert.notEqual(identify(5), identify(6));
    assert.notEqual(identify(5), identify(5, 'client'));
    const plain = { consume: async () => ({ msBeforeNext: 0 }) };
    assert.equal(fromRateLimiterFlexible({ limiter: plain }).id, undefined);
  });
});
