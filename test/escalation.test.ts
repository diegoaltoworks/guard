/** Waits, challenges, blocks and bans, one step at a time. */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { base, memoryWithClock, onEachStore, setup, wrong } from './setup.js';
import type { Draft } from './setup.js';
import { next } from './visitors.js';

onEachStore(({ storage, pass }) => {
  it('escalates: wait, challenge, block, then ban', async () => {
    const { guard, sent, details } = setup(storage, {
      open: {
        limits: [{ per: 'ip', max: 1, window: '1m', onHit: 'escalate' }],
        escalation: { ip: { steps: ['wait 100ms', 'challenge', 'block 150ms', 'ban'] } },
        level: 'open',
        challenge: {},
      },
      other: { limits: [{ per: 'ip', max: 99, window: '1m' }] },
    });
    const c = { ...base, action: 'open' as const };
    const go = () => guard.request(c);
    assert.equal((await go()).allowed, true);
    assert.deepEqual(await go(), { allowed: false, retryAfter: 1 });
    await pass(130);
    assert.equal((await go()).allowed, true);
    assert.equal(next(await go()), 'challenge');
    await pass(30);
    assert.equal((await guard.respond({ ...c, answer: sent[0]!.code })).allowed, true);
    assert.equal((await go()).allowed, true, 'passing gives a fresh window');
    assert.equal(next(await go()), 'wait');
    assert.equal(
      next(await guard.request({ ...base, action: 'other' })),
      'wait',
      'blocks apply everywhere',
    );
    await pass(180);
    assert.equal((await go()).allowed, true);
    assert.deepEqual(await go(), { allowed: false });
    assert.deepEqual(
      details().filter((d) => d?.endsWith('_started')),
      ['wait_started', 'block_started', 'ban_started'],
    );
    await guard.unban({ signal: 'ip', value: '1.1.1.1' });
    assert.equal((await guard.request({ ...base, action: 'other' })).allowed, true);
  });

  it('a burst that ignores the wait is blocked at once', async () => {
    const { guard, details } = setup(storage, {
      open: {
        limits: [{ per: 'ip', max: 5, window: '1m', onHit: 'escalate' }],
        escalation: { ip: { steps: ['wait 30s', 'block 24h'] } },
      },
    });
    const all = await Promise.all(
      Array.from({ length: 50 }, () => guard.request({ ...base, action: 'open' })),
    );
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

  it('failing a challenge while challenged moves to the next step', async () => {
    const { guard, sent } = setup(storage, {
      open: {
        level: 'open',
        challenge: { maxTries: 2 },
        limits: [{ per: 'ip', max: 1, window: '1m', onHit: 'escalate' }],
        escalation: { ip: { steps: ['challenge', 'block 1h'] } },
      },
    });
    const c = { ...base, action: 'open' as const };
    await guard.request(c);
    assert.equal(next(await guard.request(c)), 'challenge');
    await pass(30);
    for (let i = 0; i < 2; i++) await guard.respond({ ...c, answer: wrong(sent[0]!.code) });
    assert.ok((await guard.request(c)).retryAfter! > 3500);
  });

  it('one mistake is one strike', async () => {
    const { guard, sent } = setup(storage, {
      pay: {
        challenge: { maxTries: 1 },
        limits: [{ per: 'ip', count: 'failures', max: 1, window: '1m', onHit: 'escalate' }],
        escalation: { ip: { steps: ['challenge', 'ban'] } },
      },
    });
    const c = { ...base, action: 'pay' as const };
    await guard.request(c);
    await guard.respond({ ...c, answer: wrong(sent[0]!.code) });
    assert.equal(next(await guard.request(c)), 'challenge');
  });

  it('running out of code tries is a strike', async () => {
    const { guard, sent } = setup(storage, {
      pay: {
        limits: [{ per: 'ip', max: 99, window: '1m' }],
        escalation: { ip: { steps: ['block 1h'] } },
        challenge: { maxTries: 2 },
      },
    });
    const c = { ...base, action: 'pay' as const };
    await guard.request(c);
    for (let i = 0; i < 2; i++) await guard.respond({ ...c, answer: wrong(sent[0]!.code) });
    assert.equal(next(await guard.request(c)), 'wait');
  });

  it('passing a challenge does not reset a limit on the action as a whole', async () => {
    const { guard, sent } = setup(storage, {
      pay: {
        challenge: {},
        limits: [
          { per: 'action', max: 3, window: '1h' },
          { per: 'ip', max: 99, window: '1h' },
        ],
      },
    });
    const go = (n: number) => ({
      ...base,
      action: 'pay' as const,
      visitor: `v${n}`,
      subject: `r${n}`,
    });
    for (let i = 0; i < 3; i++) {
      await guard.request(go(i));
      assert.equal((await guard.respond({ ...go(i), answer: sent[i]!.code })).allowed, true);
    }
    assert.equal(next(await guard.request(go(9))), 'wait');
  });
});

it('waiting never escalates, but persisting slowly does', async () => {
  const { storage, pass } = memoryWithClock();
  const make = () =>
    setup(storage, {
      open: {
        level: 'open',
        challenge: {},
        limits: [{ per: 'ip', max: 1, window: '1h', onHit: 'escalate' }],
        escalation: { ip: { steps: ['challenge', 'block 1h', 'ban'] } },
      },
    }).guard;
  const c = { ...base, action: 'open' as const };

  const caller = make();
  await caller.request(c);
  assert.equal(next(await caller.request(c)), 'challenge');
  for (let h = 0; h < 23; h++) {
    await pass(3_600_000);
    assert.equal(next(await caller.request(c)), 'challenge');
  }
  await pass(2 * 3_600_000);
  assert.equal((await caller.request(c)).allowed, true, 'cleared after a day');

  const pushy = make();
  await pushy.request(c);
  await pushy.request(c);
  let tries = 0;
  while (next(await pushy.request(c)) === 'challenge') {
    tries++;
    await pass(10_000);
  }
  assert.equal(tries, 49);
});

it('every escalation timing can be set', async () => {
  const { storage, pass } = memoryWithClock();
  const { guard } = setup(storage, {
    open: {
      level: 'open',
      challenge: {},
      limits: [{ per: 'ip', max: 1, window: '1m', onHit: 'escalate' }],
      escalation: {
        ip: {
          steps: ['challenge', 'block 1h'],
          persist: { max: 3, window: '10s' },
          burst: 0,
          forgetAfter: '10m',
        },
      },
    },
  });
  const c = { ...base, action: 'open' as const };
  const go = async () => next(await guard.request(c));
  await go();
  for (let i = 0; i < 8; i++) {
    assert.equal(await go(), 'challenge');
    await pass(6_000);
  }
  await pass(10 * 60_000);
  assert.equal(await go(), 'allowed', 'forgotten after ten minutes');
  for (let i = 0; i < 3; i++) assert.equal(await go(), 'challenge');
  assert.equal(await go(), 'wait', 'three ignored in ten seconds');
});
