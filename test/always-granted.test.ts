/** `grants: 'always'`: an upstream server can tell that the guard allowed the request, whoever calls it. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { base, limits, onEachStore, setup, signals, what } from './setup.js';
import { next } from './visitors.js';

const always = { limits, grants: 'always' } as const;

onEachStore(({ storage, pass }) => {
  describe('a grant for every allowed request', () => {
    const intent = { ...what, action: 'look', metadata: { page: 1 } } as const;

    it('is given by request, and works once, for that intent only', async () => {
      const { raw, details } = setup(storage, { look: always });
      const { allowed, grant } = await raw.request({ intent, signals });
      assert.ok(allowed && grant);
      for (const other of [
        { ...intent, metadata: { page: 2 } },
        { ...intent, subject: 'r2' },
      ])
        assert.equal(next(await raw.redeem({ intent: other, signals, grant })), 'stop');
      const all = await Promise.all(
        Array.from({ length: 20 }, () => raw.redeem({ intent, signals, grant })),
      );
      assert.equal(all.filter((r) => r.allowed).length, 1);
      assert.equal(details().filter((d) => d === 'grant_redeemed').length, 1);
    });

    it('a full limit can not be got round by going straight to redeem', async () => {
      const { raw } = setup(storage, {
        look: { grants: 'always', limits: [{ per: 'ip', max: 1, window: '1h' }] },
      });
      const { grant } = await raw.request({ intent, signals });
      assert.equal(next(await raw.request({ intent, signals })), 'wait');
      assert.equal(next(await raw.redeem({ intent, signals })), 'stop');
      assert.equal(next(await raw.redeem({ intent, signals, grant })), 'allowed');
      assert.equal(next(await raw.redeem({ intent, signals, grant })), 'stop');
    });

    it('each allowed request gives its own, and a refused one gives none', async () => {
      const { raw } = setup(storage, {
        look: { grants: 'always', limits: [{ per: 'ip', max: 2, window: '1h' }] },
      });
      const all = [];
      for (let i = 0; i < 3; i++) all.push(await raw.request({ intent, signals }));
      const grants = all.flatMap((r) => (r.grant ? [r.grant] : []));
      assert.equal(new Set(grants.map((g) => g.id)).size, 2);
      assert.equal('grant' in all[2]!, false);
      for (const grant of grants)
        assert.equal((await raw.redeem({ intent, signals, grant })).allowed, true);
    });

    it('lasts ten minutes, or as long as validFor', async () => {
      const { raw } = setup(storage, {
        look: { ...always, level: 'open', challenge: { validFor: 100 } },
      });
      const { grant } = await raw.request({ intent, signals });
      await pass(130);
      assert.equal(next(await raw.redeem({ intent, signals, grant })), 'stop');
    });

    it('a ban or a block stops it, and it survives', async () => {
      const { raw } = setup(storage, { look: always });
      const { grant } = await raw.request({ intent, signals });
      const who = { signal: 'ip', value: signals.ip } as const;
      await raw.block({ ...who, duration: '1h' });
      assert.equal(next(await raw.redeem({ intent, signals, grant })), 'wait');
      await raw.unblock(who);
      assert.equal(next(await raw.redeem({ intent, signals, grant })), 'allowed');
    });

    it('run redeems it, and acts once', async () => {
      const { raw, details } = setup(storage, { look: always });
      let acts = 0;
      const done = await raw.run({ intent, signals, act: () => ++acts });
      assert.deepEqual(done, { allowed: true, result: 1 });
      assert.equal(details().at(-1), 'grant_redeemed');
    });

    it('modes that let everyone through ask for none', async () => {
      for (const mode of ['observe', 'off'] as const) {
        const { raw } = setup(storage, { look: { ...always, mode } });
        assert.deepEqual(await raw.request({ intent, signals }), { allowed: true });
        assert.deepEqual(await raw.redeem({ intent, signals }), { allowed: true });
      }
    });
  });

  describe('an allowed request is not a passed challenge', () => {
    const intent = { ...what, action: 'look' } as const;
    const protects = {
      level: 'open',
      challenge: { discreet: false },
      grants: 'always',
      limits: [{ per: 'subject', count: 'failures', max: 1, window: '1h', onHit: 'protect' }],
    } as const;

    it('its grant does not skip the challenge once the subject is protected', async () => {
      const { raw, sent } = setup(storage, { look: protects });
      const { grant } = await raw.request({ intent, signals });
      assert.ok(grant);
      await raw.reportFailure({ intent, signals });
      assert.equal(next(await raw.redeem({ intent, signals, grant })), 'stop');
      const { challenge } = await raw.request({ intent, signals, grant });
      assert.ok(challenge, 'holding it changes nothing');
      const answered = { ...challenge, answer: sent[0]!.code };
      const passed = await raw.respond({ intent, signals, challenge: answered });
      assert.equal(next(await raw.redeem({ intent, signals, grant: passed.grant })), 'allowed');
    });

    it('nor one that is sensitive', async () => {
      const drafts = { look: always, pay: { limits, challenge: {}, grants: 'always' } } as const;
      const { raw } = setup(storage, drafts);
      const { grant } = await raw.request({ intent, signals });
      const pay = { ...intent, action: 'pay' } as const;
      assert.equal(next(await raw.request({ intent: pay, signals, grant })), 'challenge');
      assert.equal(next(await raw.redeem({ intent: pay, signals, grant })), 'stop');
    });

    it('a passed challenge does stand in for an allowed request', async () => {
      const { raw, sent } = setup(storage, { look: protects });
      await raw.reportFailure({ intent, signals });
      const { challenge } = await raw.request({ intent, signals });
      const answered = { ...challenge!, answer: sent[0]!.code };
      const { grant } = await raw.respond({ intent, signals, challenge: answered });
      assert.deepEqual(await raw.request({ intent, signals, grant }), { allowed: true, grant });
      assert.equal(next(await raw.redeem({ intent, signals, grant })), 'allowed');
    });
  });

  it('protection leaves an action that can not challenge alone, in every call', async () => {
    const { guard, raw } = setup(storage, {
      guarded: {
        level: 'open',
        challenge: {},
        limits: [{ per: 'subject', count: 'failures', max: 1, window: '1h', onHit: 'protect' }],
      },
      other: { level: 'open', challenge: {}, limits },
      plain: { limits },
      granted: always,
    });
    await guard.reportFailure({ ...base, action: 'guarded' });
    const other = { ...base, action: 'other' as const, visitor: 'v3' };
    assert.equal(next(await guard.request(other)), 'challenge', 'it is about the subject');
    assert.equal(next(await guard.redeem(other)), 'stop');
    const plain = { ...base, action: 'plain' as const, visitor: 'v2' };
    assert.equal(next(await guard.request(plain)), 'allowed');
    assert.equal(next(await guard.redeem(plain)), 'allowed');
    const intent = { ...what, action: 'granted' as const };
    const { grant } = await raw.request({ intent, signals });
    assert.equal(next(await raw.redeem({ intent, signals })), 'stop');
    assert.equal(next(await raw.redeem({ intent, signals, grant })), 'allowed');
  });
});
