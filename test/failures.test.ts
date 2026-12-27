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
});
