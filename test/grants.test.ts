/** What a grant is tied to, and how it is used up. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { base, limits, onEachStore, setup, signals, what, wrong } from './setup.js';
import { next } from './visitors.js';

onEachStore(({ storage, pass: wait }) => {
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
      (await guard.redeem({ ...c, action: 'open', visitor: 'without one' })).allowed,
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
    await wait(30);
    await guard.respond({ ...c, answer: sent[0]!.code });
    assert.equal((await guard.redeem(c)).allowed, true);
  });

  describe('a grant that is sent has to be good, whatever the level', () => {
    const climbs = {
      level: 'open',
      challenge: { discreet: false },
      limits: [{ per: 'ip', max: 1, window: '1h', onHit: 'escalate' }],
      escalation: { ip: { steps: ['challenge', 'ban'] } },
    } as const;
    const intent = { ...what, action: 'open', metadata: { to: 'A' } } as const;
    /** Over the limit, then through the challenge. */
    async function pass() {
      const s = setup(storage, { open: climbs, look: { limits } });
      await s.raw.request({ intent, signals });
      const { challenge } = await s.raw.request({ intent, signals });
      assert.ok(challenge);
      const answered = { ...challenge, answer: s.sent[0]!.code };
      const { grant } = await s.raw.respond({ intent, signals, challenge: answered });
      assert.ok(grant);
      return { ...s, grant };
    }

    it('works once on an escalated open action, even in parallel', async () => {
      const { raw, grant, details } = await pass();
      const all = await Promise.all(
        Array.from({ length: 20 }, () => raw.redeem({ intent, signals, grant })),
      );
      assert.equal(all.filter((r) => r.allowed).length, 1);
      assert.deepEqual(await raw.redeem({ intent, signals, grant }), { allowed: false });
      assert.equal(details().at(-1), 'no_grant');
    });

    it('is refused for anything else, and is still there for its own intent', async () => {
      const { raw, grant } = await pass();
      for (const other of [
        { ...intent, metadata: { to: 'B' } },
        { ...intent, subject: 'r2' },
        { ...intent, resource: 'payment' },
        { ...intent, action: 'look' as const },
      ])
        assert.deepEqual(await raw.redeem({ intent: other, signals, grant }), { allowed: false });
      assert.deepEqual(await raw.redeem({ intent, signals, grant }), { allowed: true });
    });

    it('is refused when it is made up or odd, and allowed when there is none', async () => {
      const { raw } = setup(storage, { look: { limits } });
      const look = { ...what, action: 'look' as const };
      for (const grant of [{ id: 'made-up' }, { id: 'a.b' }, { id: '' }, {}, 'text', 0] as never[])
        assert.deepEqual(await raw.redeem({ intent: look, signals, grant }), { allowed: false });
      for (const grant of [undefined, null] as never[])
        assert.deepEqual(await raw.redeem({ intent: look, signals, grant }), { allowed: true });
    });

    it('is refused when it is too old', async () => {
      const { raw, sent } = setup(storage, {
        open: { ...climbs, challenge: { discreet: false, validFor: 100 } },
      });
      await raw.request({ intent, signals });
      const { challenge } = await raw.request({ intent, signals });
      const answered = { ...challenge!, answer: sent[0]!.code };
      const { grant } = await raw.respond({ intent, signals, challenge: answered });
      await wait(130);
      assert.deepEqual(await raw.redeem({ intent, signals, grant }), { allowed: false });
    });
  });
});
