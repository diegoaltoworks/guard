/** A lookup with limits on the source, the order and the action, all at once. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { onEachStore, setup } from './setup.js';
import type { Draft } from './setup.js';
import { next } from './visitors.js';

onEachStore(({ storage, pass }) => {
  describe('lookups with several limits', () => {
    const lookup: Draft = {
      limits: [
        { per: 'ip', count: 'distinct', max: 5, window: '1h', onHit: 'escalate' },
        { per: 'subject', count: 'failures', max: 3, window: '7d', onHit: 'protect' },
        {
          per: 'action',
          count: 'failures',
          max: 12,
          window: '5m',
          onHit: 'protect',
          protectFor: '15m',
        },
      ],
      escalation: { ip: { steps: ['block 1h'] } },
      level: 'open',
      challenge: {},
    };
    const orders: Record<string, { postcode: string; email: string }> = {
      N100: { postcode: 'AB1 2CD', email: 'ada@example.com' },
      N200: { postcode: 'EF3 4GH', email: 'grace@example.com' },
    };
    const site = () => {
      const s = setup(storage, { lookup }, ({ subject, metadata }) =>
        orders[subject]?.postcode === metadata['postcode'] ? orders[subject]?.email : undefined,
      );
      const intent = (ip: string, ref: string, postcode: string) => ({
        action: 'lookup' as const,
        resource: 'order',
        signals: { ip },
        visitor: ip,
        subject: ref,
        metadata: { postcode },
      });
      const open = async (ip: string, ref: string, postcode: string) => {
        const c = intent(ip, ref, postcode);
        const r = await s.guard.request(c);
        if (!r.allowed) return next(r);
        if (orders[ref]?.postcode === postcode) return 'open';
        await s.guard.reportFailure(c);
        return 'wrong';
      };
      return { ...s, open, intent };
    };

    it('one source, many orders: blocks the source, right or wrong', async () => {
      const { open } = site();
      assert.equal(await open('1', 'N200', 'EF3 4GH'), 'open');
      for (let i = 0; i < 4; i++) assert.equal(await open('1', `R${i}`, 'XX1 1XX'), 'wrong');
      assert.equal(await open('1', 'N100', 'AB1 2CD'), 'wait');
      assert.equal(await open('2', 'N100', 'AB1 2CD'), 'open');
    });

    it('many sources, one order: protects it, and its owner still gets in', async () => {
      const { open, intent, guard, sent } = site();
      for (let i = 0; i < 3; i++) assert.equal(await open(`a${i}`, 'N100', 'XX1 1XX'), 'wrong');
      assert.equal(await open('b1', 'N100', 'YY2 2YY'), 'challenge', 'wrong postcode');
      assert.equal(
        await open('b2', 'N100', 'AB1 2CD'),
        'challenge',
        'right postcode looks the same',
      );
      await pass(40);
      assert.deepEqual(
        sent.map((d) => d.to),
        ['ada@example.com'],
        'only the owner gets a code',
      );
      const code = sent[0]!.code;
      assert.equal(
        next(await guard.respond({ ...intent('b1', 'N100', 'YY2 2YY'), answer: code })),
        'challenge',
      );
      assert.equal(
        (await guard.respond({ ...intent('b2', 'N100', 'AB1 2CD'), answer: code })).allowed,
        true,
      );
      assert.equal(await open('b2', 'N100', 'AB1 2CD'), 'open');
      assert.equal(await open('b3', 'N200', 'EF3 4GH'), 'open', 'other orders are unaffected');
    });

    it('correcting a wrong postcode gets a real code at once', async () => {
      const { open, sent } = site();
      for (let i = 0; i < 3; i++) await open(`a${i}`, 'N100', 'XX1 1XX');
      await open('me', 'N100', 'AB1 2CE');
      await open('me', 'N100', 'AB1 2CD');
      await pass(40);
      assert.equal(sent.length, 1);
    });

    it('wrong details do not use up the codes for a subject', async () => {
      const { open, sent } = site();
      for (let i = 0; i < 3; i++) await open(`a${i}`, 'N100', 'XX1 1XX');
      for (let i = 0; i < 20; i++) {
        await open(`b${i}`, 'N100', `Wrong${i}`);
        await pass(2);
      }
      await open('me', 'N100', 'AB1 2CD');
      await pass(40);
      assert.equal(sent.length, 1);
    });

    it('many sources, many orders: protects the action', async () => {
      const { open } = site();
      for (let i = 0; i < 12; i++) assert.equal(await open(`c${i}`, `X${i}`, 'XX1 1XX'), 'wrong');
      assert.equal(await open('new', 'X99', 'XX1 1XX'), 'challenge');
    });

    it("a blocked source cannot run up a order's failures", async () => {
      const { open, events } = site();
      for (let i = 0; i < 6; i++) await open('1', `R${i}`, 'XX1 1XX');
      events.length = 0;
      for (let i = 0; i < 5; i++) assert.equal(await open('1', 'N100', 'XX1 1XX'), 'wait');
      assert.ok(!events.some((e) => e.call === 'report_failure'));
      assert.equal(await open('2', 'N100', 'AB1 2CD'), 'open');
    });
  });
});
