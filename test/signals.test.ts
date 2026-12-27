import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { memoryStorage } from '../src/adapters/memory.js';
import { createGuard } from '../src/index.js';
import { next } from './visitors.js';
import type {
  GuardEvent,
  Limit,
  Limits,
  OpenStrategy,
  Per,
  Signals,
  Strategy,
} from '../src/index.js';

const all: Signals = {
  device: 'd',
  ip: '1',
  userAgent: 'ua',
  hostname: 'www',
  client: 'web',
  channel: 'online',
};
const intent = { resource: 'order', subject: 'A', action: 'go' as const };

function setup(strategy: Strategy) {
  const events: GuardEvent[] = [];
  const issued: Signals[] = [];
  const checked: Signals[] = [];
  const guard = createGuard({
    storage: memoryStorage(),
    secret: 'x'.repeat(40),
    strategies: { go: strategy },
    onEvent: ({ event }) => void events.push(event),
    challenges: {
      by: {
        issue: async (what) => issued.push(what.signals) > 0,
        verify: async (what) => {
          checked.push(what.signals);
          return true;
        },
      },
    },
  });
  return { guard, events, issued, checked };
}
const on = (per: Per, more: Partial<OpenStrategy> = {}): OpenStrategy => ({
  level: 'open',
  limits: [{ per, max: 1, window: '1m' }],
  ...more,
});

describe('signals', () => {
  it('counts by each standard fact, and by ip and user agent together', async () => {
    for (const per of [...Object.keys(all), 'ipAgent', 'subject', 'action'] as Per[]) {
      const { guard } = setup(on(per));
      assert.equal((await guard.request({ intent, signals: all })).allowed, true, per);
      assert.equal(next(await guard.request({ intent, signals: all })), 'wait', per);
    }
    const { guard } = setup(on('ipAgent'));
    await guard.request({ intent, signals: all });
    assert.equal(
      (await guard.request({ intent, signals: { ...all, userAgent: 'other' } })).allowed,
      true,
    );
    assert.equal((await guard.request({ intent, signals: { ...all, ip: '2' } })).allowed, true);
  });

  for (const [name, signals] of Object.entries({
    'no signals at all': undefined,
    'an empty object': {},
    undefined: { device: undefined },
    'an empty string': { device: '' },
    'only spaces': { device: '  ' },
    null: { device: null as never },
    'a list': { device: ['a', 'b'] as never },
    'a different one': { ip: '1' },
  })) {
    it(`refuses every call when a limit's signal is ${name}`, async () => {
      const { guard, events } = setup(on('device'));
      const c = { intent, signals };
      for (const call of [
        guard.request(c),
        guard.respond({ ...c, challenge: { id: 'x', answer: 'x' } }),
        guard.redeem(c),
      ]) {
        assert.deepEqual(await call, { allowed: false });
      }
      assert.ok(
        events
          .filter((e) => !e.step)
          .every(
            (e) => e.detail === 'signal_missing' && e.signal === 'device' && e.outcome === 'failed',
          ),
      );
      await guard.reportFailure(c);
    });
  }

  it('refuses for an escalation, a failure limit and half of ipAgent too', async () => {
    const escalation = { device: { steps: ['wait 1m'] } } as const;
    const failures: Limits = [
      { per: 'device', count: 'failures', max: 1, window: '1m', onHit: 'escalate' },
    ];
    for (const s of [
      on('ip', { escalation }),
      on('ip', { limits: failures, escalation }),
      on('ipAgent'),
    ]) {
      assert.equal(next(await setup(s).guard.request({ intent, signals: { ip: '1' } })), 'stop');
    }
  });

  it('refuses a name that arrives misspelt from a flag, and one that was never sent', async () => {
    const { guard } = setup(on('devise' as never));
    assert.equal(next(await guard.request({ intent, signals: all })), 'stop');
  });

  it('counts nothing when it refuses, and still counts a reported failure against what is there', async () => {
    const strategy = on('device', {
      limits: [
        { per: 'device', max: 9, window: '1m' },
        { per: 'subject', count: 'failures', max: 1, window: '1m', onHit: 'protect' },
        { per: 'ip', max: 1, window: '1m' },
      ],
      challenge: { by: 'by' },
    });
    const { guard } = setup(strategy);
    await guard.request({ intent, signals: { ip: '1' } });
    assert.equal((await guard.request({ intent, signals: all })).allowed, true);
    await guard.reportFailure({ intent, signals: {} });
    assert.equal(next(await guard.request({ intent, signals: { ...all, ip: '2' } })), 'challenge');
  });

  it('observe records it and lets the caller through', async () => {
    const { guard, events } = setup(on('device', { mode: 'observe' }));
    assert.equal((await guard.request({ intent })).allowed, true);
    assert.equal(events.at(-1)!.detail, 'signal_missing');
  });

  it('gives the challenge the same signals, and lets them change before the answer', async () => {
    const { guard, issued, checked } = setup({
      level: 'sensitive',
      limits: on('action').limits,
      challenge: { by: 'by' },
    });
    const { challenge } = await guard.request({ intent, signals: all });
    assert.ok(challenge);
    const moved = { ...all, ip: '9' };
    const { grant } = await guard.respond({
      intent,
      signals: moved,
      challenge: { ...challenge, answer: 'x' },
    });
    assert.ok(grant);
    assert.deepEqual([issued[0], checked[0]], [all, moved]);
    assert.equal((await guard.redeem({ intent, signals: all, grant })).allowed, true);
  });

  it('will not take a made-up ipAgent', async () => {
    await assert.rejects(
      setup(on('ip')).guard.request({ intent, signals: { ip: '1', ipAgent: 'x' } as never }),
      /ipAgent/,
    );
  });

  it('makes a typing mistake a type error', () => {
    // @ts-expect-error not a signal
    const limit: Limit = { per: 'devise', max: 1, window: '1m' };
    // @ts-expect-error not a signal
    const signals: Signals = { devise: 'x' };
    // @ts-expect-error not a signal
    const escalation: Strategy['escalation'] = { devise: { steps: ['ban'] } };
    assert.ok(limit && signals && escalation);
  });
});
