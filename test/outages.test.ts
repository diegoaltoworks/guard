/** What happens when the storage, the sender or the provider is down. */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { localIssuer } from '../src/adapters/local-issuer.js';
import { memoryStorage } from '../src/adapters/memory.js';
import { createGuard } from '../src/index.js';
import type { StoragePort } from '../src/index.js';
import { base, secret, setup, signals, what } from './setup.js';
import { next } from './visitors.js';

const limits = [{ per: 'ip', max: 5, window: '1m' }] as const;
const broken = new Proxy({} as StoragePort, {
  get: () => async () => {
    throw new Error('down');
  },
});

it('fails closed unless an open strategy opts out', async () => {
  const { guard, details } = setup(broken, {
    shut: { limits },
    view: { limits, onStorageError: 'allowed' },
  });
  assert.deepEqual(await guard.request({ ...base, action: 'shut' }), { allowed: false });
  assert.equal((await guard.request({ ...base, action: 'view' })).allowed, true);
  const pay = setup(broken, { pay: { limits, challenge: {} } });
  assert.equal(next(await pay.guard.redeem({ ...base, action: 'pay' })), 'stop');
  assert.deepEqual(details(), ['storage_error', 'storage_error']);
});

it('a failed issue does not leave a stuck challenge', async () => {
  let fail = true;
  const by = localIssuer({
    secret,
    send: async () => {
      if (fail) throw new Error('smtp');
      return true;
    },
  });
  const guard = createGuard({
    storage: memoryStorage(),
    secret,
    strategies: { pay: { level: 'sensitive', limits, challenge: { by } } },
  });
  assert.equal(next(await guard.request({ intent: { ...what, action: 'pay' }, signals })), 'stop');
  fail = false;
  assert.equal(
    next(await guard.request({ intent: { ...what, action: 'pay' }, signals })),
    'challenge',
  );
});

it('works with any challenge port, and never grants when it cannot verify', async () => {
  const seen: string[] = [];
  let mode: 'down' | 'no' | 'yes' = 'down';
  const guard = createGuard({
    storage: memoryStorage(),
    secret,
    strategies: {
      pay: {
        level: 'sensitive',
        limits,
        challenge: {
          maxTries: 3,
          by: {
            issue: async ({ challenge: c }) => seen.push(`${c.id}|${c.subject}|${c.action}`) > 0,
            verify: async ({ challenge: c, answer }) => {
              seen.push(`${c.id}|${c.subject}|${c.action}`);
              if (mode === 'down') throw new Error('provider down');
              return mode === 'yes' && answer === 'token';
            },
          },
        },
      },
    },
  });
  const { challenge } = await guard.request({ intent: { ...what, action: 'pay' }, signals });
  assert.ok(challenge);
  const c = {
    intent: { ...what, action: 'pay' as const },
    signals,
    challenge: { ...challenge, answer: 'token' },
  };
  assert.equal(next(await guard.respond(c)), 'challenge');
  mode = 'no';
  assert.equal(next(await guard.respond(c)), 'challenge');
  mode = 'yes';
  assert.equal((await guard.respond(c)).allowed, true);
  assert.equal(new Set(seen).size, 1, 'issue and verify see the same challenge');
});
