import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { TypedInMemoryProvider, OpenFeature } from '@openfeature/server-sdk';
import { flaggedStrategies, openFeatureStrategies } from '../src/adapters/flags.js';
import { memoryStorage } from '../src/adapters/memory.js';
import { localIssuer } from '../src/adapters/local-issuer.js';
import { createGuard } from '../src/index.js';
import { next, visitors } from './visitors.js';
import type { From, GuardEvent, StrategiesPort, Strategy } from '../src/index.js';

const secret = 'test-secret-test-secret-test-secret';
const c = { action: 'transfer' as const, signals: { ip: '1' }, resource: 'order', subject: 'r' };
const sensitive: Strategy = {
  level: 'sensitive',
  limits: [{ per: 'ip', max: 3, window: '1h', onHit: 'escalate' }],
  escalation: { ip: { steps: ['block 1h'] } },
  challenge: { by: 'code' },
};

function setup(strategies: Record<'transfer', Strategy> | StrategiesPort<'transfer'>) {
  const sent: string[] = [];
  const events: GuardEvent[] = [];
  const shared = {
    storage: memoryStorage(),
    secret,
    onEvent: ({ event }: { event: GuardEvent }) => void events.push(event),
    challenges: { code: localIssuer({ secret, send: async (m) => sent.push(m.code) > 0 }) },
  };
  const guard =
    typeof strategies === 'object' && 'get' in strategies
      ? visitors(createGuard({ ...shared, strategies }))
      : visitors(createGuard({ ...shared, strategies }));
  const finals = () => events.filter((e) => !e.step);
  return { guard, sent, events, finals, last: () => finals().at(-1)! };
}

describe('modes', () => {
  it('off grants without checking or counting', async () => {
    const { guard, events } = setup({ transfer: { ...sensitive, mode: 'off' } });
    for (let i = 0; i < 10; i++) assert.equal((await guard.request(c)).allowed, true);
    assert.equal((await guard.redeem(c)).allowed, true);
    assert.ok(events.every((e) => e.detail === 'mode_off' && !e.step));
  });

  it('one service redeems what another was given, and needs nothing once the action is off', async () => {
    const storage = memoryStorage();
    const sent: string[] = [];
    let mode: 'enforce' | 'off' = 'enforce';
    const service = () =>
      createGuard({
        storage,
        secret,
        strategies: { get: (_: From<'transfer'>) => ({ ...sensitive, mode }) },
        challenges: { code: localIssuer({ secret, send: async (m) => sent.push(m.code) > 0 }) },
      });
    const [downstream, upstream] = [service(), service()];
    const args = {
      intent: { resource: 'order', subject: 'r', action: 'transfer' },
      signals: { ip: '1' },
    } as const;
    const { challenge } = await downstream.request(args);
    assert.ok(challenge);
    const { grant } = await downstream.respond({
      ...args,
      challenge: { ...challenge, answer: sent[0]! },
    });
    assert.equal((await upstream.redeem(args)).allowed, false, 'it was not passed on');
    assert.equal((await upstream.redeem({ ...args, grant })).allowed, true);
    assert.equal((await upstream.redeem({ ...args, grant })).allowed, false);
    mode = 'off';
    assert.deepEqual(await downstream.request(args), { allowed: true });
    assert.deepEqual(await upstream.redeem(args), { allowed: true });
  });

  it('closed refuses everything', async () => {
    const { guard, last } = setup({ transfer: { ...sensitive, mode: 'closed' } });
    for (const call of [guard.request(c), guard.respond({ ...c, answer: '1' }), guard.redeem(c)]) {
      assert.deepEqual(await call, { allowed: false });
    }
    assert.equal(last().detail, 'mode_closed');
  });

  it('observe grants everything, reports what would have happened, and sends nothing', async () => {
    const { guard, sent, finals } = setup({ transfer: { ...sensitive, mode: 'observe' } });
    for (let i = 0; i < 5; i++) assert.deepEqual(await guard.request(c), { allowed: true });
    assert.deepEqual(
      finals().map((e) => e.outcome),
      ['challenged', 'challenged', 'challenged', 'blocked', 'blocked'],
    );
    assert.ok(finals().every((e) => e.mode === 'observe' && e.status === 'allowed'));
    assert.equal((await guard.respond({ ...c, answer: 'x' })).allowed, true);
    assert.equal((await guard.redeem(c)).allowed, true);
    assert.equal(sent.length, 0);
  });

  it('observing leaves no trace on a strategy that enforces', async () => {
    let mode: 'observe' | 'enforce' = 'observe';
    const { guard } = setup({ get: () => ({ ...sensitive, mode }) });
    for (let i = 0; i < 20; i++) await guard.request(c);
    mode = 'enforce';
    assert.equal(next(await guard.request(c)), 'challenge', 'the observed block does not apply');
  });

  it('observe assumes a challenge would have been passed', async () => {
    const { guard, finals } = setup({
      transfer: {
        level: 'open',
        mode: 'observe',
        challenge: { by: 'code' },
        limits: [{ per: 'ip', max: 2, window: '1h', onHit: 'escalate' }],
        escalation: { ip: { steps: ['challenge', 'block 1h'], burst: 3, persist: 3 } },
      },
    });
    for (let i = 0; i < 6; i++) await guard.request(c);
    assert.deepEqual(
      finals().map((e) => e.outcome),
      ['allowed', 'allowed', 'challenged', 'allowed', 'allowed', 'blocked'],
    );
  });
});

describe('live strategies', () => {
  it('changes apply to the next call', async () => {
    let now: Strategy = sensitive;
    const { guard, sent } = setup({ get: () => now });
    assert.equal(next(await guard.request(c)), 'challenge');
    now = { level: 'open', limits: [{ per: 'ip', max: 99, window: '1m' }] };
    assert.equal((await guard.request(c)).allowed, true);
    assert.equal(
      (await guard.redeem(c)).allowed,
      true,
      'the same code works when no grant is needed',
    );
    assert.equal(next(await guard.respond({ ...c, answer: sent[0]! })), 'stop');
    now = sensitive;
    assert.equal(next(await guard.redeem(c)), 'stop', 'and is strict again when one is');
    now = { ...sensitive, mode: 'closed' };
    assert.equal(next(await guard.request(c)), 'stop');
  });

  it('keeps the last good strategy when the source breaks or sends rubbish', async () => {
    let answer: () => unknown = () => ({ ...sensitive, mode: 'closed' });
    const { guard, events, last } = setup({ get: () => answer() as Strategy });
    await guard.request(c);
    const rubbish = [
      undefined,
      {},
      { level: 'open' },
      { ...sensitive, mode: 'of' },
      { ...sensitive, limits: 'none' },
      { ...sensitive, challenge: { by: 'nope' } },
      { ...sensitive, challenge: { by: 'constructor' } },
      { ...sensitive, limits: [{ per: 'ip', max: 3, window: 'soon' }] },
      { ...sensitive, limits: [{ per: 'ip', max: 3, window: '1h', onHit: 'ignore' }] },
      { ...sensitive, limits: [{ per: 'ip', limiter: 'nope' }] },
    ];
    for (const bad of rubbish) {
      events.length = 0;
      answer = () => bad;
      assert.equal(next(await guard.request(c)), 'stop', JSON.stringify(bad));
      assert.equal(events[0]!.detail, 'strategy_error', JSON.stringify(bad));
      assert.equal(last().detail, 'mode_closed', 'still closed');
    }
    answer = () => {
      throw new Error('down');
    };
    await guard.request(c);
    assert.equal(last().detail, 'mode_closed');
  });

  describe('when answers arrive out of order', () => {
    /** A source that answers when it is told to. */
    function slow() {
      const waiting: { answer: (s: Strategy) => void; fail: (e: Error) => void }[] = [];
      const get = () =>
        new Promise<Strategy>((answer, fail) => {
          waiting.push({ answer, fail });
        });
      return { ...setup({ get, defaults: { transfer: sensitive } }), waiting };
    }
    const closed: Strategy = { ...sensitive, mode: 'closed' };
    const down = new Error('down');

    it('an answer to an earlier call never replaces a later one', async () => {
      const { guard, waiting, last } = slow();
      const calls = [guard.request(c), guard.request(c)];
      waiting[1]!.answer(closed);
      assert.equal(next(await calls[1]!), 'stop');
      waiting[0]!.answer(sensitive);
      await calls[0];
      const during = guard.request(c);
      waiting[2]!.fail(down);
      assert.equal(next(await during), 'stop');
      assert.equal(last().detail, 'mode_closed');
    });

    it('a later answer still replaces an earlier one', async () => {
      const { guard, waiting } = slow();
      const calls = [guard.request(c), guard.request(c)];
      waiting[0]!.answer(closed);
      waiting[1]!.answer(sensitive);
      await Promise.all(calls);
      const during = guard.request(c);
      waiting[2]!.fail(down);
      assert.equal(next(await during), 'challenge');
    });

    it('a later answer that is invalid or fails replaces nothing', async () => {
      const { guard, waiting, last } = slow();
      const calls = [guard.request(c), guard.request(c), guard.request(c)];
      waiting[2]!.fail(down);
      waiting[1]!.answer({ level: 'open' } as Strategy);
      waiting[0]!.answer(closed);
      await Promise.all(calls);
      const during = guard.request(c);
      waiting[3]!.fail(down);
      await during;
      assert.equal(last().detail, 'mode_closed');
    });
  });

  it('uses defaults before the first good answer, and refuses without them', async () => {
    const get = () => {
      throw new Error('down');
    };
    assert.equal(
      next(await setup({ get, defaults: { transfer: sensitive } }).guard.request(c)),
      'challenge',
    );
    const bare = setup({ get });
    assert.deepEqual(await bare.guard.request(c), { allowed: false });
    assert.equal(bare.last().detail, 'strategy_error');
    assert.throws(() => setup({ get, defaults: { transfer: { level: 'sensitive' } as Strategy } }));
  });

  it('flags replace fields, and can target a device', async () => {
    const port = flaggedStrategies({
      defaults: { transfer: sensitive },
      varies: true,
      read: ({ signals }) => (signals.device === 'staff' ? { mode: 'off' } : undefined),
    });
    const { guard } = setup(port);
    assert.equal(
      (await guard.request({ ...c, signals: { ip: '1', device: 'staff' } })).allowed,
      true,
    );
    assert.equal(next(await guard.request(c)), 'challenge');
  });

  it('works with a real OpenFeature client', async () => {
    const flag = (variant: 'none' | 'closed' | 'tight') => ({
      'guard.transfer': {
        variants: {
          none: {},
          closed: { mode: 'closed' },
          tight: { limits: [{ per: 'ip', max: 1, window: '1h' }] },
        },
        defaultVariant: variant,
        disabled: false,
      },
    });
    const provider = new TypedInMemoryProvider(flag('none'));
    await OpenFeature.setProviderAndWait(provider);
    const { guard, last } = setup(
      openFeatureStrategies({ defaults: { transfer: sensitive }, client: OpenFeature.getClient() }),
    );
    assert.equal(next(await guard.request(c)), 'challenge');
    provider.putConfiguration(flag('closed'));
    assert.equal(next(await guard.request(c)), 'stop');
    provider.putConfiguration(flag('tight'));
    await guard.request({ ...c, signals: { ip: '2' } });
    await guard.request({ ...c, signals: { ip: '2' } });
    assert.equal(last().detail, 'window_full');
    await OpenFeature.close();
  });
});
