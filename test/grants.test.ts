/** What a grant is tied to, and how it is used up. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { base, limits, onEachStore, setup, wrong } from './setup.js';
import { next } from './visitors.js';

onEachStore(({ storage, pass }) => {
  it('challenges once, grants, and ties the grant to whoever asked, and to the subject', async () => {
    const { guard, sent } = setup(storage, { pay: { limits, challenge: {} } });
    const c = { ...base, action: 'pay' as const };
    const first = await guard.request(c);
    assert.equal(next(first), 'challenge');
    assert.deepEqual(await guard.request(c), first, 'asking again with the same id sends nothing');
    assert.equal(sent.length, 1);
    const code = sent[0]!.code;
    assert.equal(next(await guard.respond({ ...c, visitor: 'v2', answer: code })), 'stop');
    assert.equal(next(await guard.respond({ ...c, subject: 'r2', answer: code })), 'stop');
    assert.equal(next(await guard.respond({ ...c, answer: wrong(code) })), 'challenge');
    const { grant, ...rest } = await guard.respond({ ...c, answer: code });
    assert.deepEqual(rest, { allowed: true });
    assert.ok(grant?.id);
    assert.equal((await guard.request(c)).allowed, true);
    assert.equal(next(await guard.respond({ ...c, answer: code })), 'stop', 'single use');
    assert.equal(next(await guard.request({ ...c, visitor: 'v2' })), 'challenge');
    assert.equal(next(await guard.request({ ...c, subject: 'r2' })), 'challenge');
  });

  describe('two actions on one subject', () => {
    const two = () => {
      const s = setup(storage, {
        act: { limits, challenge: {} },
        other: { limits, challenge: {} },
        look: { limits },
      });
      const on = (detail: string, more = {}) => ({
        ...base,
        action: 'act' as const,
        metadata: { detail, n: 1 },
        ...more,
      });
      return { ...s, on };
    };

    it('a code only works for the action it was sent for', async () => {
      const { guard, sent, on } = two();
      await guard.request(on('A'));
      await guard.request(on('B'));
      assert.equal(
        next(await guard.respond({ ...on('B'), answer: sent[0]!.code })),
        'challenge',
        'code A on B',
      );
      assert.equal(
        next(await guard.respond({ ...on('A'), answer: sent[1]!.code })),
        'stop',
        'code B on A',
      );
      assert.equal((await guard.respond({ ...on('B'), answer: sent[1]!.code })).allowed, true);
      assert.equal(next(await guard.redeem(on('A'))), 'stop');
      assert.equal(next(await guard.redeem({ ...on('B'), action: 'other' })), 'stop');
      assert.equal((await guard.redeem(on('B'))).allowed, true);
    });

    it('leaving the metadata out does not get round it', async () => {
      const { guard, sent, on } = two();
      const { metadata: _, ...bare } = on('A');
      await guard.request(on('A'));
      await guard.respond({ ...on('A'), answer: sent[0]!.code });
      assert.equal(next(await guard.redeem(bare)), 'stop');
      assert.equal((await guard.redeem(on('A'))).allowed, true);
    });

    it('a new request kills the old code', async () => {
      const { guard, sent, on, details } = two();
      await guard.request(on('A'));
      await guard.request(on('B'));
      assert.equal(next(await guard.respond({ ...on('A'), answer: sent[0]!.code })), 'stop');
      assert.equal(details().at(-1), 'intent_changed');
      assert.equal(next(await guard.redeem(on('A'))), 'stop');
    });

    it('a new request kills the old grant', async () => {
      const { guard, sent, on } = two();
      await guard.request(on('A'));
      await guard.respond({ ...on('A'), answer: sent[0]!.code });
      await guard.request(on('B'));
      assert.equal(next(await guard.redeem(on('A'))), 'stop');
    });

    it('repeats, other callers, other subjects and open actions leave it alone', async () => {
      const { guard, sent, on } = two();
      await guard.request(on('A'));
      await guard.request({ ...on('A'), metadata: { n: 1, detail: 'A' } });
      assert.equal(sent.length, 1, 'the order of details does not matter');
      await guard.request(on('B', { visitor: 'other' }));
      await guard.request(on('B', { subject: 'r2' }));
      await guard.request({ ...base, action: 'look' });
      assert.equal((await guard.respond({ ...on('A'), answer: sent[0]!.code })).allowed, true);
      await guard.request(on('B', { visitor: 'other' }));
      assert.equal((await guard.redeem(on('A'))).allowed, true);
    });
  });

  it('the same reference on another resource is another subject', async () => {
    const { guard, sent } = setup(storage, {
      pay: {
        challenge: {},
        limits: [{ per: 'subject', count: 'failures', max: 1, window: '1h', onHit: 'escalate' }],
        escalation: { subject: { steps: ['wait 1h'] } },
      },
    });
    const c = { ...base, action: 'pay' as const };
    const other = { ...c, resource: 'payment' };
    await guard.request(c);
    assert.equal(next(await guard.respond({ ...other, answer: sent[0]!.code })), 'stop');
    await guard.request(other);
    assert.equal(sent.length, 2);
    await guard.reportFailure(c);
    assert.deepEqual(
      [next(await guard.request(c)), next(await guard.request(other))],
      ['wait', 'challenge'],
    );
  });

  it('redeem: one grant allows one write', async () => {
    const { guard, sent, details } = setup(storage, { pay: { limits, challenge: {} } });
    const c = { ...base, action: 'pay' as const };
    const denied = { allowed: false };
    assert.deepEqual(await guard.redeem(c), denied, 'nothing to redeem yet');
    await guard.request(c);
    assert.deepEqual(await guard.redeem(c), denied, 'an open challenge is not a grant');
    await guard.respond({ ...c, answer: sent[0]!.code });
    assert.equal((await guard.request(c)).allowed, true, 'asking does not use it up');
    assert.deepEqual(await guard.redeem({ ...c, subject: 'r2' }), denied);
    assert.deepEqual(await guard.redeem({ ...c, visitor: 'v2' }), denied);
    const all = await Promise.all(Array.from({ length: 20 }, () => guard.redeem(c)));
    assert.equal(all.filter((r) => r.allowed).length, 1);
    assert.equal(details().filter((d) => d === 'grant_redeemed').length, 1);
    assert.equal(next(await guard.request(c)), 'challenge', 'the next write needs a new challenge');
    assert.equal(sent.length, 2);
  });

  it('redeem: a ban stops it without losing the grant', async () => {
    const { guard, sent } = setup(storage, { pay: { limits, challenge: {} }, open: { limits } });
    const c = { ...base, action: 'pay' as const };
    await guard.request(c);
    await guard.respond({ ...c, answer: sent[0]!.code });
    await guard.ban({ signal: 'ip', value: '1.1.1.1' });
    assert.equal(next(await guard.redeem(c)), 'stop');
    await guard.unban({ signal: 'ip', value: '1.1.1.1' });
    assert.equal((await guard.redeem(c)).allowed, true);
    assert.equal(
      (await guard.redeem({ ...c, action: 'open' })).allowed,
      true,
      'an open strategy needs no grant',
    );
  });

  it('redeem on an open strategy still wants a grant when one was asked for', async () => {
    const { guard, sent } = setup(storage, {
      open: {
        level: 'open',
        challenge: {},
        limits: [{ per: 'ip', max: 1, window: '1m', onHit: 'escalate' }],
        escalation: { ip: { steps: ['challenge', 'ban'] } },
      },
    });
    const c = { ...base, action: 'open' as const };
    await guard.request(c);
    assert.equal((await guard.redeem(c)).allowed, true);
    assert.equal(next(await guard.request(c)), 'challenge');
    for (let i = 0; i < 30; i++) assert.equal(next(await guard.redeem(c)), 'stop');
    await pass(30);
    await guard.respond({ ...c, answer: sent[0]!.code });
    assert.equal((await guard.redeem(c)).allowed, true);
  });
});
