import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { randomUUID } from 'node:crypto';
import { memoryStorage } from '../src/adapters/memory.js';
import { createGuard } from '../src/index.js';
import { next, visitors } from './visitors.js';
import type { GuardEvent, StoragePort, Strategy } from '../src/index.js';

const secret = 'test-secret-test-secret-test-secret';
const stores: [string, StoragePort][] = [['memory', memoryStorage()]];
type Draft = Omit<Strategy, 'level' | 'challenge'>;

function setup<S extends string>(storage: StoragePort, drafts: Record<S, Draft>) {
  const strategies = Object.fromEntries(Object.entries<Draft>(drafts).map(([name, d]) => [name, { level: 'open', ...d }])) as Record<S, Strategy>;
  const events: GuardEvent[] = [];
  const guard = createGuard({
    storage, secret, strategies, prefix: randomUUID(),
    onEvent: ({ event }) => void events.push(event),
  });
  return { guard: visitors(guard), raw: guard, details: () => events.filter((e) => !e.step).map((e) => e.detail) };
}
const base = { signals: { ip: '1.1.1.1' }, resource: 'order', subject: 'r1' };

for (const [name, storage] of stores) {
  describe(name, () => {
    it('a burst that ignores the wait is blocked at once', async () => {
      const { guard, details } = setup(storage, {
        open: { limits: [{ per: 'ip', max: 5, window: '1m', onHit: 'escalate' }], escalation: { ip: { steps: ['wait 30s', 'block 24h'] } } },
      });
      const all = await Promise.all(Array.from({ length: 50 }, () => guard.request({ ...base, action: 'open' })));
      assert.equal(all.filter((r) => r.allowed).length, 5);
      assert.equal(details().filter((d) => d === 'burst').length, 1);
      assert.ok((await guard.request({ ...base, action: 'open' })).retryAfter! > 86_000);
    });

    it('strikes are per strategy unless shared', async () => {
      const make = (shared: boolean): Draft => ({
        limits: [{ per: 'ip', max: 1, window: '1m', onHit: 'escalate' }],
        escalation: { ip: { steps: ['wait 60s'], shared } },
      });
      for (const shared of [false, true]) {
        const { guard } = setup(storage, { a: make(shared), b: make(shared) });
        await guard.request({ ...base, action: 'a' });
        await guard.request({ ...base, action: 'a' });
        assert.equal((await guard.request({ ...base, action: 'b' })).allowed, !shared);
      }
    });

    const limits = [{ per: 'ip', max: 100, window: '1m' }] as const;

    it('an action or a subject can be blocked by name', async () => {
      const { guard } = setup(storage, { pay: { limits }, look: { limits } });
      const may = async (action: 'pay' | 'look', subject = 'r1') => (await guard.request({ ...base, action, subject })).allowed;
      await guard.block({ signal: 'action', value: 'pay', duration: '1h' });
      assert.deepEqual([await may('pay'), await may('look')], [false, true]);
      await guard.unblock({ signal: 'action', value: 'pay' });
      await guard.block({ signal: 'subject', value: 'order:r1', duration: '1h' });
      assert.deepEqual([await may('pay'), await may('pay', 'r2')], [false, true]);
    });

    describe('shared limits are divided', () => {
      it('a refused caller does not count towards limits that others share', async () => {
        const { guard } = setup(storage, { look: { limits: [
          { per: 'device', max: 2, window: '1h' }, { per: 'subject', max: 4, window: '1h' }, { per: 'action', max: 6, window: '1h' },
        ] } });
        const look = (device: string, subject: string) => guard.request({ ...base, action: 'look', subject, signals: { device } });
        await guard.ban({ signal: 'device', value: 'banned' });
        for (let i = 0; i < 9; i++) assert.equal(next(await look('banned', 'hot')), 'stop');
        for (let i = 0; i < 9; i++) await look('greedy', 'hot');
        assert.equal((await look('a', 'hot')).allowed, true);
        assert.equal((await look('b', 'hot')).allowed, true);
        for (let i = 0; i < 9; i++) assert.equal(next(await look(`c${i}`, 'hot')), 'wait', 'the subject is full');
        assert.equal((await look('d', 'other')).allowed, true, 'and none of those reached the limit for everyone');
        assert.equal((await look('e', 'other')).allowed, true);
        assert.equal(next(await look('f', 'other')), 'wait');
      });
    });
  });
}

describe('failure handling', () => {
  const limits = [{ per: 'ip', max: 5, window: '1m' }] as const;

  it('rejects an intent it cannot hash faithfully', async () => {
    const { guard } = setup(memoryStorage(), { pay: { limits } });
    const bad = (more: object) => assert.rejects(guard.request({ ...base, action: 'pay', ...more } as never));
    await bad({ metadata: { amount: undefined } });
    await bad({ metadata: { amount: NaN } });
    await bad({ metadata: { list: new Array(3) } });
    await bad({ metadata: { at: new Date() } });
    await bad({ metadata: 'text' });
    await bad({ action: { name: 'pay' } });
    await bad({ action: 'unknown' });
    await bad({ subject: '' });
    await bad({ resource: undefined });
    await bad({ resource: 'order:N123' });
    await bad({ signals: { subject: 'x' } });
    await bad({ signals: null });
    await bad({ contact: 'a@example.com' });
    await bad({ challenge: { id: 'x' } });
    const { raw } = setup(memoryStorage(), { pay: { limits } });
    await assert.rejects(raw.request({ ...base, action: 'pay' } as never), /by name/);
    assert.equal((await guard.request({ ...base, action: 'pay', metadata: { a: [1, { b: null }] } })).allowed, true);
  });
});
