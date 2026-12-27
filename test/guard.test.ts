import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { memoryStorage } from '../src/adapters/memory.js';
import { fromIoredis, redisStorage } from '../src/adapters/redis.js';
import { localIssuer } from '../src/adapters/local-issuer.js';
import { createGuard } from '../src/index.js';
import { next, visitors } from './visitors.js';
import type {
  Challenge,
  GuardEvent,
  IssuedChallenge,
  StoragePort,
  Strategy,
} from '../src/index.js';

const secret = 'test-secret-test-secret-test-secret';
const stores: [string, StoragePort][] = [['memory', memoryStorage()]];
let redis: Redis | undefined;
if (process.env.REDIS_URL) {
  redis = new Redis(process.env.REDIS_URL);
  stores.push(['redis', redisStorage({ run: fromIoredis({ client: redis }) })]);
}
after(() => redis?.disconnect());

type Draft = Omit<Strategy, 'level' | 'challenge'> & {
  level?: Strategy['level'];
  challenge?: Partial<Challenge>;
};

/** Sensitive if it has a challenge, unless it says otherwise. */
function setup<S extends string>(
  storage: StoragePort,
  drafts: Record<S, Draft>,
  recipient: (c: IssuedChallenge) => string | undefined = () => 'a@example.com',
) {
  const sent: { to: string; code: string; id: string }[] = [];
  const by = localIssuer({
    secret,
    send: async ({ code, challenge }) => {
      const to = recipient(challenge);
      if (to) sent.push({ to, code, id: challenge.id });
      return to !== undefined;
    },
  });
  const strategies = Object.fromEntries(
    Object.entries<Draft>(drafts).map(([name, d]) => [
      name,
      {
        level: d.challenge ? 'sensitive' : 'open',
        ...d,
        challenge: d.challenge && { by, ...d.challenge },
      },
    ]),
  ) as Record<S, Strategy>;
  const events: GuardEvent[] = [];
  const guard = createGuard({
    storage,
    secret,
    strategies,
    prefix: randomUUID(),
    onEvent: ({ event }) => void events.push(event),
  });
  return {
    guard: visitors(guard),
    raw: guard,
    sent,
    events,
    details: () => events.filter((e) => !e.step).map((e) => e.detail),
  };
}
const base = { signals: { ip: '1.1.1.1' }, resource: 'order', subject: 'r1' };
const { signals, ...what } = base;
const wrong = (code: string) => (code === '000000' ? '000001' : '000000');

for (const [name, storage] of stores) {
  describe(name, () => {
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
      await sleep(130);
      assert.equal((await go()).allowed, true);
      assert.equal(next(await go()), 'challenge');
      await sleep(30);
      assert.equal((await guard.respond({ ...c, answer: sent[0]!.code })).allowed, true);
      assert.equal((await go()).allowed, true, 'passing gives a fresh window');
      assert.equal(next(await go()), 'wait');
      assert.equal(
        next(await guard.request({ ...base, action: 'other' })),
        'wait',
        'blocks apply everywhere',
      );
      await sleep(180);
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
        await sleep(40);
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
        await sleep(40);
        assert.equal(sent.length, 1);
      });

      it('wrong details do not use up the codes for a subject', async () => {
        const { open, sent } = site();
        for (let i = 0; i < 3; i++) await open(`a${i}`, 'N100', 'XX1 1XX');
        for (let i = 0; i < 20; i++) {
          await open(`b${i}`, 'N100', `Wrong${i}`);
          await sleep(2);
        }
        await open('me', 'N100', 'AB1 2CD');
        await sleep(40);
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
      await sleep(30);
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

    const limits = [{ per: 'ip', max: 100, window: '1m' }] as const;

    it('challenges once, grants, and ties the grant to whoever asked, and to the subject', async () => {
      const { guard, sent } = setup(storage, { pay: { limits, challenge: {} } });
      const c = { ...base, action: 'pay' as const };
      const first = await guard.request(c);
      assert.equal(next(first), 'challenge');
      assert.deepEqual(
        await guard.request(c),
        first,
        'asking again with the same id sends nothing',
      );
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

    it('respond does not reveal which details are right', async () => {
      const { raw } = setup(
        storage,
        {
          look: {
            level: 'open',
            challenge: { maxTries: 3 },
            limits: [{ per: 'subject', count: 'failures', max: 1, window: '1h', onHit: 'protect' }],
          },
        },
        ({ metadata }) => (metadata['postcode'] === 'right' ? 'ada@example.com' : undefined),
      );
      const c = (postcode: string) => ({
        ...what,
        action: 'look' as const,
        metadata: { postcode },
      });
      await raw.reportFailure({ intent: c('x'), signals });
      const replies = async (asked: string, answered: string) => {
        const first = await raw.request({ intent: c(asked), signals });
        assert.ok(first.challenge);
        const out: string[] = [`${String(first.allowed)} ${Object.keys(first).join()}`];
        for (let i = 0; i < 4; i++) {
          const reply = await raw.respond({
            intent: c(answered),
            signals,
            challenge: { ...first.challenge, answer: '000000' },
          });
          out.push(next(reply));
        }
        return out;
      };
      assert.deepEqual(await replies('right', 'right'), await replies('wrong', 'wrong'));
      assert.deepEqual(await replies('right', 'wrong'), await replies('wrong', 'right'));
    });

    describe('the challenge id', () => {
      const pay = () => setup(storage, { pay: { limits, challenge: {} } });
      const c = { ...what, action: 'pay' as const };

      it('is made by the guard, new each time, and comes back while the challenge lasts', async () => {
        const { raw, sent } = pay();
        const [a, b] = [
          await raw.request({ intent: c, signals }),
          await raw.request({ intent: c, signals }),
        ];
        assert.ok(a.challenge && b.challenge && a.challenge.id !== b.challenge.id);
        assert.equal(sent.length, 2, 'without the id, nobody can tell it is the same caller');
        const wrongCode = await raw.respond({
          intent: c,
          signals,
          challenge: { ...a.challenge, answer: wrong(sent[0]!.code) },
        });
        assert.equal(wrongCode.challenge?.id, a.challenge.id);
        assert.equal(
          (
            await raw.respond({
              intent: c,
              signals,
              challenge: { ...a.challenge, answer: sent[0]!.code },
            })
          ).challenge,
          undefined,
        );
      });

      it('a code only works with its own id', async () => {
        const { raw, sent } = pay();
        const [a, b] = [
          await raw.request({ intent: c, signals }),
          await raw.request({ intent: c, signals }),
        ];
        assert.ok(a.challenge && b.challenge);
        assert.equal(
          next(
            await raw.respond({
              intent: c,
              signals,
              challenge: { ...b.challenge, answer: sent[0]!.code },
            }),
          ),
          'challenge',
        );
        const passed = await raw.respond({
          intent: c,
          signals,
          challenge: { ...a.challenge, answer: sent[0]!.code },
        });
        assert.ok(passed.grant);
        for (const grant of [undefined, a.challenge, b.challenge])
          assert.equal(next(await raw.redeem({ intent: c, signals, grant })), 'stop');
        assert.deepEqual(await raw.redeem({ intent: c, signals, grant: passed.grant }), {
          allowed: true,
        });
        assert.equal(next(await raw.redeem({ intent: c, signals, grant: passed.grant })), 'stop');
      });

      it('only a right answer gives a grant, and only once', async () => {
        const { raw, sent } = pay();
        const { challenge } = await raw.request({ intent: c, signals });
        assert.ok(challenge);
        assert.equal(
          'grant' in
            (await raw.respond({
              intent: c,
              signals,
              challenge: { ...challenge, answer: wrong(sent[0]!.code) },
            })),
          false,
        );
        const all = await Promise.all(
          Array.from({ length: 4 }, () =>
            raw.respond({ intent: c, signals, challenge: { ...challenge, answer: sent[0]!.code } }),
          ),
        );
        assert.equal(all.filter((r) => r.grant).length, 1);
      });

      it('a grant still held means no second challenge', async () => {
        const { raw, sent } = pay();
        const { challenge } = await raw.request({ intent: c, signals });
        assert.ok(challenge);
        const { grant } = await raw.respond({
          intent: c,
          signals,
          challenge: { ...challenge, answer: sent[0]!.code },
        });
        assert.deepEqual(await raw.request({ intent: c, signals, grant }), {
          allowed: true,
          grant,
        });
        assert.equal(
          next(await raw.request({ intent: c, signals, challenge })),
          'challenge',
          'the challenge id is not enough',
        );
        assert.equal(sent.length, 2);
      });

      it('anything made up, missing or odd is refused, and a request with one starts afresh', async () => {
        const { raw, sent } = pay();
        for (const id of [
          'made-up',
          'a.b',
          'a.b.c',
          '.',
          '',
          ' ',
          undefined,
          null,
          5,
          {},
          'x'.repeat(5_000),
        ] as never[]) {
          assert.deepEqual(
            await raw.respond({ intent: c, signals, challenge: { id, answer: '123456' } }),
            { allowed: false },
          );
          assert.equal(next(await raw.redeem({ intent: c, signals, grant: { id } })), 'stop');
        }
        const fresh = await raw.request({ intent: c, signals, challenge: { id: 'made-up' } });
        assert.ok(
          fresh.challenge && fresh.challenge.id !== 'made-up',
          'a caller never picks its own',
        );
        assert.equal(sent.length, 1);
      });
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

    it('an action or a subject can be blocked by name', async () => {
      const { guard } = setup(storage, { pay: { limits }, look: { limits } });
      const may = async (action: 'pay' | 'look', subject = 'r1') =>
        (await guard.request({ ...base, action, subject })).allowed;
      await guard.block({ signal: 'action', value: 'pay', duration: '1h' });
      assert.deepEqual([await may('pay'), await may('look')], [false, true]);
      await guard.unblock({ signal: 'action', value: 'pay' });
      await guard.block({ signal: 'subject', value: 'order:r1', duration: '1h' });
      assert.deepEqual([await may('pay'), await may('pay', 'r2')], [false, true]);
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
      assert.equal(
        next(await guard.request(c)),
        'challenge',
        'the next write needs a new challenge',
      );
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

    it('failed responses count as failures by themselves, across callers', async () => {
      const { guard, sent } = setup(storage, {
        pay: {
          limits: [{ per: 'subject', count: 'failures', max: 3, window: '1h', onHit: 'escalate' }],
          escalation: { subject: { steps: ['wait 30s'] } },
          challenge: {},
        },
      });
      const c = (n: number) => ({ ...base, action: 'pay' as const, visitor: `v${n}` });
      for (let i = 0; i < 3; i++) {
        assert.equal(next(await guard.request(c(i))), 'challenge');
        assert.equal(
          next(await guard.respond({ ...c(i), answer: wrong(sent[i]!.code) })),
          'challenge',
        );
      }
      assert.equal(next(await guard.request(c(9))), 'wait');
    });

    it('login: reported failures protect the account, which stays available', async () => {
      const { guard, sent } = setup(
        storage,
        {
          login: {
            level: 'open',
            challenge: {},
            limits: [
              { per: 'subject', count: 'failures', max: 3, window: '15m', onHit: 'protect' },
            ],
          },
        },
        ({ metadata }) => (metadata['password'] === 'right' ? 'ada@example.com' : undefined),
      );
      const intent = (visitor: string, password: string) => ({
        ...base,
        action: 'login' as const,
        visitor,
        subject: 'ada',
        metadata: { password },
      });
      const login = async (visitor: string, password: string) => {
        const r = await guard.request(intent(visitor, password));
        if (!r.allowed) return next(r);
        if (password === 'right') return 'in';
        await guard.reportFailure(intent(visitor, password));
        return 'wrong';
      };
      for (let i = 0; i < 3; i++) assert.equal(await login(`v${i}`, 'wrong'), 'wrong');
      assert.equal(
        await login('v9', 'right'),
        'challenge',
        'even the right password now needs a code',
      );
      assert.equal(await login('v9', 'wrong'), 'challenge');
      await sleep(40);
      sent.length = 0;
      assert.equal(await login('ada', 'right'), 'challenge');
      await sleep(40);
      assert.equal(
        (await guard.respond({ ...intent('ada', 'right'), answer: sent[0]!.code })).allowed,
        true,
      );
      assert.equal(await login('ada', 'right'), 'in');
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
      await sleep(30);
      await guard.respond({ ...c, answer: sent[0]!.code });
      assert.equal((await guard.redeem(c)).allowed, true);
    });

    it('kills a code after max tries, even in parallel', async () => {
      const { guard, sent, details } = setup(storage, {
        pay: { limits, challenge: { maxTries: 3 } },
      });
      const c = { ...base, action: 'pay' as const };
      await guard.request(c);
      const code = sent[0]!.code;
      await Promise.all(
        Array.from({ length: 10 }, () => guard.respond({ ...c, answer: wrong(code) })),
      );
      assert.equal(details().filter((t) => t === 'answer_wrong').length, 2);
      assert.ok(details().includes('answer_exhausted'));
      assert.equal(next(await guard.respond({ ...c, answer: code })), 'stop');
    });

    it('expires codes and grants, and never carries a grant to another action', async () => {
      const { guard, sent } = setup(storage, {
        lax: { limits, challenge: { expires: 150, validFor: '1h' } },
        strict: { limits, challenge: { validFor: 100 } },
      });
      const c = { ...base, action: 'lax' as const };
      await guard.request(c);
      await sleep(180);
      assert.equal(next(await guard.respond({ ...c, answer: sent[0]!.code })), 'stop');
      await guard.request(c);
      assert.equal((await guard.respond({ ...c, answer: sent[1]!.code })).allowed, true);
      await sleep(130);
      assert.equal((await guard.request(c)).allowed, true);
      assert.equal(next(await guard.request({ ...c, action: 'strict' })), 'challenge');
    });

    it('limits challenges sent for one subject, whoever asks', async () => {
      const { guard, sent } = setup(storage, {
        pay: { limits, challenge: { issues: { max: 2, window: '1h' } } },
      });
      const go = (ip: string, subject = 'r1') =>
        guard.request({ ...base, action: 'pay', signals: { ip }, visitor: ip, subject });
      await go('a');
      await go('b');
      assert.equal(next(await go('c')), 'wait');
      assert.equal(next(await go('c', 'r2')), 'challenge');
      assert.equal(sent.length, 3);
    });

    describe('shared limits are divided', () => {
      const pay = { limits, challenge: {} };
      const from = (device: string, ip: string, subject = 'r1') => ({
        ...base,
        subject,
        action: 'pay' as const,
        signals: { device, ip },
        visitor: device,
      });

      it('one source gets part of the codes for a subject, and the owner still gets one', async () => {
        const { guard, sent, events } = setup(storage, { pay });
        const asks = await Promise.all(
          Array.from({ length: 9 }, (_, i) =>
            guard.request({ ...from('thief', '6.6.6.6'), visitor: String(i) }),
          ),
        );
        assert.equal(asks.filter((r) => r.challenge).length, 3);
        assert.ok(
          events
            .filter((e) => e.step === 'issue' && e.detail === 'issue_limit')
            .every((e) => e.signal === 'device' || e.signal === 'ip'),
        );
        assert.equal(
          next(await guard.request(from('new cookie', '6.6.6.6'))),
          'wait',
          'a new device on the same address gets no more',
        );
        assert.equal(
          next(await guard.request(from('thief', '7.7.7.7'))),
          'wait',
          'nor does the same device on a new address',
        );
        assert.equal(next(await guard.request(from('owner', '1.1.1.1'))), 'challenge');
        assert.equal(sent.length, 4);
      });

      it('a source that has passed before keeps a share of its own', async () => {
        const { guard, sent, events } = setup(storage, { pay });
        const owner = from('owner', '1.1.1.1');
        await guard.request(owner);
        assert.equal((await guard.respond({ ...owner, answer: sent[0]!.code })).allowed, true);
        await guard.redeem(owner);
        for (let i = 0; i < 9; i++) await guard.request(from(`v${i}`, `9.9.9.${i}`));
        assert.equal(
          next(await guard.request(from('other', '8.8.8.8'))),
          'wait',
          'the shared allowance is gone',
        );
        assert.equal(events.filter((e) => e.step === 'issue').at(-1)!.signal, undefined);
        assert.equal(
          next(await guard.request({ ...from('owner', '2.2.2.2') })),
          'challenge',
          'known by its device, on a new address',
        );
        await guard.request({ ...owner, visitor: 'again' });
        assert.equal(
          next(await guard.request({ ...owner, visitor: 'and again' })),
          'wait',
          'but it has a limit too',
        );
        for (let i = 0; i < 9; i++) await guard.request(from(`v${i}`, `9.9.9.${i}`, 'r2'));
        assert.equal(
          next(
            await guard.request({ ...from('owner', '3.3.3.3', 'r2'), visitor: 'other subject' }),
          ),
          'wait',
          'known for one subject only',
        );
      });

      it('a challenge that reached nobody uses up nothing', async () => {
        let there = false;
        const { guard } = setup(storage, { pay }, () => (there ? 'a@example.com' : undefined));
        for (let i = 0; i < 9; i++)
          assert.equal(next(await guard.request(from('a', '1.1.1.1'))), 'stop');
        there = true;
        assert.equal(next(await guard.request(from('a', '1.1.1.1'))), 'challenge');
      });

      it('a refused caller does not count towards limits that others share', async () => {
        const { guard } = setup(storage, {
          look: {
            limits: [
              { per: 'device', max: 2, window: '1h' },
              { per: 'subject', max: 4, window: '1h' },
              { per: 'action', max: 6, window: '1h' },
            ],
          },
        });
        const look = (device: string, subject: string) =>
          guard.request({ ...base, action: 'look', subject, signals: { device } });
        await guard.ban({ signal: 'device', value: 'banned' });
        for (let i = 0; i < 9; i++) assert.equal(next(await look('banned', 'hot')), 'stop');
        for (let i = 0; i < 9; i++) await look('greedy', 'hot');
        assert.equal((await look('a', 'hot')).allowed, true);
        assert.equal((await look('b', 'hot')).allowed, true);
        for (let i = 0; i < 9; i++)
          assert.equal(next(await look(`c${i}`, 'hot')), 'wait', 'the subject is full');
        assert.equal(
          (await look('d', 'other')).allowed,
          true,
          'and none of those reached the limit for everyone',
        );
        assert.equal((await look('e', 'other')).allowed, true);
        assert.equal(next(await look('f', 'other')), 'wait');
      });
    });

    it('no answer is right until somebody was sent the challenge, and nobody can tell', async () => {
      let reply: () => Promise<boolean> = async () => true;
      const by = {
        issue: () => reply(),
        verify: async ({ answer }: { answer: string }) => answer === 'right',
      };
      const guard = createGuard({
        storage,
        secret,
        prefix: randomUUID(),
        strategies: {
          pay: {
            level: 'sensitive',
            limits,
            challenge: { by, discreet: true, issues: { max: 2, window: '1h', perSource: 2 } },
          },
        },
      });
      const args = (subject: string) =>
        ({ intent: { resource: 'order', subject, action: 'pay' }, signals }) as const;
      const start = async (subject: string) => {
        const { challenge } = await guard.request(args(subject));
        await sleep(30);
        return (answer: string) =>
          guard.respond({ ...args(subject), challenge: { ...challenge!, answer } });
      };
      const real = await start('real');
      const shape = async (r: Promise<{ allowed: boolean }>) => Object.keys(await r).join();
      const wrongOnReal = await shape(real('wrong'));
      assert.equal((await real('right')).allowed, true);

      reply = async () => false;
      const decoy = await start('decoy');
      reply = async () => {
        throw new Error('mail is down');
      };
      const failed = await start('failed');
      reply = async () => true;
      await start('full');
      await start('full');
      const overLimit = await start('full');
      for (const answer of [decoy, failed, overLimit]) {
        for (let i = 0; i < 4; i++) assert.equal(await shape(answer('right')), wrongOnReal);
        assert.deepEqual(
          await answer('right'),
          { allowed: false },
          'it runs out of tries like any other',
        );
      }

      let arrived = (_: boolean) => {};
      reply = () =>
        new Promise((r) => {
          arrived = r;
        });
      const slow = await start('slow');
      assert.equal((await slow('right')).allowed, false, 'an answer given before it was sent');
      arrived(true);
      await sleep(30);
      assert.equal((await slow('right')).allowed, true);
    });

    it('refuses a sensitive action when there is nobody to ask', async () => {
      const { guard, details } = setup(
        storage,
        { pay: { limits, challenge: {} } },
        () => undefined,
      );
      assert.deepEqual(await guard.request({ ...base, action: 'pay' }), { allowed: false });
      assert.equal(details().at(-1), 'no_recipient');
    });

    it('bans stop request and respond', async () => {
      const { guard, sent } = setup(storage, { pay: { limits, challenge: {} } });
      const c = { ...base, action: 'pay' as const };
      await guard.request(c);
      await guard.ban({ signal: 'ip', value: '1.1.1.1' });
      const denied = { allowed: false };
      assert.deepEqual(await guard.request(c), denied);
      assert.deepEqual(await guard.respond({ ...c, answer: sent[0]!.code }), denied);
      await guard.unban({ signal: 'ip', value: '1.1.1.1' });
      assert.equal((await guard.respond({ ...c, answer: sent[0]!.code })).allowed, true);
    });
  });
}

it('waiting never escalates, but persisting slowly does', async () => {
  let time = 1e12;
  const make = () =>
    setup(memoryStorage({ now: () => time }), {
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
    time += 3_600_000;
    assert.equal(next(await caller.request(c)), 'challenge');
  }
  time += 2 * 3_600_000;
  assert.equal((await caller.request(c)).allowed, true, 'cleared after a day');

  const pushy = make();
  await pushy.request(c);
  await pushy.request(c);
  let tries = 0;
  while (next(await pushy.request(c)) === 'challenge') {
    tries++;
    time += 10_000;
  }
  assert.equal(tries, 49);
});

it('every escalation timing can be set', async () => {
  let time = 1e12;
  const { guard } = setup(memoryStorage({ now: () => time }), {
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
    time += 6_000;
  }
  time += 10 * 60_000;
  assert.equal(await go(), 'allowed', 'forgotten after ten minutes');
  for (let i = 0; i < 3; i++) assert.equal(await go(), 'challenge');
  assert.equal(await go(), 'wait', 'three ignored in ten seconds');
});

describe('failure handling', () => {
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
    assert.equal(
      next(await guard.request({ intent: { ...what, action: 'pay' }, signals })),
      'stop',
    );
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

  it('rejects an intent it cannot hash faithfully', async () => {
    const { guard } = setup(memoryStorage(), { pay: { limits } });
    const bad = (more: object) =>
      assert.rejects(guard.request({ ...base, action: 'pay', ...more } as never));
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
    assert.equal(
      (await guard.request({ ...base, action: 'pay', metadata: { a: [1, { b: null }] } })).allowed,
      true,
    );
  });

  it('rejects unsafe configuration', () => {
    const by = localIssuer({ secret, send: async () => true });
    // Flags and plain JavaScript can hold anything, so these skip the types on purpose.
    const make =
      (s: Record<string, unknown>, key = secret) =>
      () =>
        createGuard({
          storage: memoryStorage(),
          secret: key,
          strategies: { s: { level: 'open', limits, ...s } as never },
        });
    assert.doesNotThrow(make({ level: 'sensitive', challenge: { by } }));
    assert.throws(make({ level: 'sensitive' }));
    assert.throws(make({ level: 'other' }));
    assert.throws(make({ challenge: {} }));
    assert.throws(make({ limits }, 'short'));
    assert.throws(make({ limits: [] }));
    assert.throws(make({ limit: limits }), /unknown field "limit" in the strategy/);
    assert.throws(
      make({ limits: [{ ...limits[0], onhit: 'wait' }] }),
      /unknown field "onhit" in a limit/,
    );
    assert.throws(make({ challenge: { by, maxTry: 3 } }), /unknown field "maxTry"/);
    assert.throws(
      make({ challenge: { by, issues: { max: 2, window: '1h', perSource: 3 } } }),
      /more issues than there are/,
    );
    assert.throws(
      make({ challenge: { by, issues: { max: 2, window: '1h', perSource: 0 } } }),
      /perSource/,
    );
    assert.throws(make({ limits: [{ ...limits[0], protectFor: '1h' }] }), /does not protect/);
    assert.throws(make({ escalation: { ip: { steps: ['ban'], shared: 'yes' } } }), /true or false/);
    for (const junk of [null, 'x', 3, []]) assert.throws(make({ limits: [junk] }));
    for (const junk of [null, 'x', 3, []]) assert.throws(make({ challenge: junk }));
    assert.throws(make({ limits: [{ per: 'ip', max: 0, window: '1m' }] }));
    assert.throws(make({ level: 'sensitive', challenge: { by }, onStorageError: 'allowed' }));
    assert.throws(make({ limits: [{ ...limits[0], onHit: 'escalate' }] }));
    assert.throws(make({ limits: [{ ...limits[0], onHit: 'protect' }] }));
    assert.throws(make({ limits: [{ ...limits[0], count: 'failures' }] }));
    assert.throws(make({ limits, escalation: { ip: { steps: ['challenge'] } } }));
    assert.throws(make({ limits, escalation: { ip: { steps: ['block soon'] } } }));
  });
});

describe('mistakes in a call', () => {
  const strategies = {
    look: { level: 'open', limits: [{ per: 'ip', max: 5, window: '1m' }] },
  } as const;
  const make = () => createGuard({ storage: memoryStorage(), secret, strategies });

  it('refuses a subject that is not text, because all objects would read the same', async () => {
    for (const subject of [{ id: 1 }, ['a'], 42, null]) {
      const intent = { resource: 'order', subject, action: 'look' } as never;
      await assert.rejects(make().request({ intent, signals: { ip: '1' } }), /subject/);
    }
  });
  it('rejects a bad duration, and never throws before there is a promise', async () => {
    const guard = make();
    for (const call of [
      () => guard.ban({ signal: 'ip', value: '1', duration: 'soon' as never }),
      () => guard.block({ signal: 'ip', value: '1', duration: undefined as never }),
    ])
      await call().then(
        () => assert.fail('it was accepted'),
        (error: unknown) => assert.match(String(error), /Invalid duration/),
      );
  });
  it('says what is wrong with a secret that is not set', () => {
    const missing = process.env.NOT_SET!;
    const send = async () => true;
    assert.throws(
      () => createGuard({ storage: memoryStorage(), secret: missing, strategies }),
      /32 characters/,
    );
    assert.throws(() => localIssuer({ secret: missing, send }), /32 characters/);
  });
});
