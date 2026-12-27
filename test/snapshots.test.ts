/** Rules that are changed after they were checked. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { memoryStorage } from '../src/adapters/memory.js';
import { createGuard } from '../src/index.js';
import type { BansPort, GuardEvent, StrategiesPort, Strategy } from '../src/index.js';
import { next } from './visitors.js';

const secret = 'test-secret-test-secret-test-secret';
const intent = { resource: 'order', subject: 'r', action: 'act' } as const;
const ask = { intent, signals: { ip: '1' } };
/** What plain JavaScript can do to a strategy. */
type Loose = Record<string, unknown> & { limits: Record<string, unknown>[] };
const rules = (more: object = {}): Loose => ({
  level: 'open',
  limits: [{ per: 'ip', max: 100, window: '1m' }],
  ...more,
});
const asStrategy = (loose: Loose) => loose as unknown as Strategy;

function live(get: StrategiesPort<'act'>['get'], isBanned: BansPort = async () => false) {
  const events: GuardEvent[] = [];
  const guard = createGuard<'act'>({
    storage: memoryStorage(),
    secret,
    strategies: { get },
    challenges: { by: { issue: async () => true, verify: async () => true } },
    isBanned,
    onEvent: ({ event }) => void events.push(event),
  });
  return { guard, errors: () => events.filter((e) => e.step === 'strategy').length };
}

describe('a live strategy that is changed in place', () => {
  it('is checked again, and the last good one stays in force', async () => {
    const mine = rules();
    const { guard, errors } = live(() => asStrategy(mine));
    assert.equal(next(await guard.request(ask)), 'allowed');
    mine['level'] = 'sensitive'; // with no challenge
    assert.equal(next(await guard.request(ask)), 'allowed');
    assert.equal(errors(), 1, 'the change was seen, and refused');
    mine['level'] = 'open';
    mine.limits[0]!['max'] = 0;
    await guard.request(ask);
    assert.equal(errors(), 2, 'at any depth');
    mine.limits[0]!['max'] = 100;
    mine['mode'] = 'closed';
    assert.equal(next(await guard.request(ask)), 'stop', 'a good change applies at once');
    mine['mode'] = 'nonsense';
    assert.equal(next(await guard.request(ask)), 'stop', 'and it is the one to fall back on');
  });

  it('is checked when a function gives the same object each time', async () => {
    const mine = rules();
    const { guard, errors } = live(() => () => asStrategy(mine));
    assert.equal(next(await guard.request(ask)), 'allowed');
    mine['level'] = 'sensitive';
    assert.equal(next(await guard.request(ask)), 'stop', 'nothing good to fall back on');
    assert.equal(errors(), 1);
  });

  it('can not change a call in progress', async () => {
    const mine = rules({ level: 'sensitive', challenge: { by: 'by' } });
    // Asked while the signals are judged, before the level is looked at.
    const change = async () => {
      mine['level'] = 'open';
      return false;
    };
    const { guard } = live(() => asStrategy(mine), change);
    assert.equal(next(await guard.request(ask)), 'challenge');
    assert.equal(next(await guard.request(ask)), 'allowed', 'the next one goes by the new rules');
  });
});

it('strategies in code are kept as they were when they were checked, and stay yours', async () => {
  const mine = rules({ limits: [{ per: 'ip', max: 1, window: '1h' }] });
  const guard = createGuard<'act'>({
    storage: memoryStorage(),
    secret,
    strategies: { act: asStrategy(mine) },
  });
  mine.limits[0]!['max'] = 100;
  mine['mode'] = 'off';
  assert.equal(next(await guard.request(ask)), 'allowed');
  assert.equal(next(await guard.request(ask)), 'wait');
});

it('ports are used as they are, and inherited fields count', async () => {
  class Counter {
    calls = 0;
    async count() {
      return { ok: ++this.calls < 2, retryMs: 1_000 };
    }
  }
  const limiter = new Counter();
  const guard = createGuard<'act' | 'shut'>({
    storage: memoryStorage(),
    secret,
    strategies: {
      act: { level: 'open', limits: [{ per: 'ip', limiter }] },
      shut: Object.create(rules({ mode: 'closed' })) as Strategy,
    },
  });
  assert.equal(next(await guard.request(ask)), 'allowed');
  assert.equal(next(await guard.request(ask)), 'wait');
  assert.equal(limiter.calls, 2);
  const shut = { ...ask, intent: { ...intent, action: 'shut' as const } };
  assert.equal(next(await guard.request(shut)), 'stop');
});

it('grants must be a known word, and can not go with allowing when storage is down', () => {
  const make = (more: object) => () =>
    createGuard<'act'>({
      storage: memoryStorage(),
      secret,
      strategies: { act: asStrategy(rules(more)) },
    });
  assert.throws(make({ grants: 'sometimes' }), /unknown grants "sometimes"/);
  assert.throws(make({ grants: true }), /unknown grants/);
  assert.throws(make({ grants: 'always', onStorageError: 'allowed' }), /always gives a grant/);
  assert.doesNotThrow(make({ grants: 'always', onStorageError: 'denied' }));
  assert.doesNotThrow(make({ grants: 'challenged', onStorageError: 'allowed' }));
});
