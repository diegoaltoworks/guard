/** Failures that the guard sees for itself, and those it is told about. */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { base, onEachStore, setup, wrong } from './setup.js';
import { next } from './visitors.js';

onEachStore(({ storage, pass }) => {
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
          limits: [{ per: 'subject', count: 'failures', max: 3, window: '15m', onHit: 'protect' }],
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
    await pass(40);
    sent.length = 0;
    assert.equal(await login('ada', 'right'), 'challenge');
    await pass(40);
    assert.equal(
      (await guard.respond({ ...intent('ada', 'right'), answer: sent[0]!.code })).allowed,
      true,
    );
    assert.equal(await login('ada', 'right'), 'in');
  });

  it('login: reported failures make a source wait, longer each time, and nobody else', async () => {
    const { guard, raw } = setup(storage, {
      login: {
        limits: [{ per: 'ip', count: 'failures', max: 3, window: '15m', onHit: 'escalate' }],
        escalation: { ip: { steps: ['wait 150ms', 'wait 300ms', 'block 1h'] } },
      },
    });
    const from = (ip: string) => ({
      resource: 'account',
      subject: 'ada',
      action: 'login' as const,
      signals: { ip },
    });
    const login = async (ip: string, password: string) => {
      const result = await guard.request(from(ip));
      if (!result.allowed) return next(result);
      if (password === 'right') return 'in';
      await guard.reportFailure(from(ip));
      return 'wrong';
    };
    const failThreeTimes = async () => {
      for (let i = 0; i < 3; i++) assert.equal(await login('1', 'wrong'), 'wrong');
    };
    for (const wait of [150, 300]) {
      await failThreeTimes();
      assert.equal(await login('1', 'right'), 'wait', 'even with the right password');
      assert.equal(await login('2', 'right'), 'in', 'the account is open to everyone else');
      await pass(wait + 30);
      assert.equal(await login('1', 'right'), 'in', 'waiting is enough');
    }
    await failThreeTimes();
    const { retryAfter } = await raw.request({
      intent: { resource: 'account', subject: 'ada', action: 'login' },
      signals: { ip: '1' },
    });
    assert.ok(retryAfter !== undefined && retryAfter > 3_000, 'the third time is a block');
  });

  it('failures that arrive together, or during a wait, are one strike', async () => {
    const { guard } = setup(storage, {
      login: {
        limits: [{ per: 'ip', count: 'failures', max: 2, window: '15m', onHit: 'escalate' }],
        escalation: { ip: { steps: ['wait 200ms', 'ban'] } },
      },
    });
    const c = { ...base, action: 'login' as const };
    await Promise.all(Array.from({ length: 10 }, () => guard.reportFailure(c)));
    assert.equal(next(await guard.request(c)), 'wait');
    await pass(230);
    assert.equal(next(await guard.request(c)), 'allowed');
  });
});
