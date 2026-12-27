/** How many challenges are sent, to whom, and what the caller can tell from it. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import { createGuard } from '../src/index.js';
import { base, limits, onEachStore, secret, setup, signals, what } from './setup.js';
import { next } from './visitors.js';

onEachStore(({ storage, pass }) => {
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
        next(await guard.request({ ...from('owner', '3.3.3.3', 'r2'), visitor: 'other subject' })),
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
      await pass(30);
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
    await pass(30);
    assert.equal((await slow('right')).allowed, true);
  });

  it('refuses a sensitive action when there is nobody to ask', async () => {
    const { guard, details } = setup(storage, { pay: { limits, challenge: {} } }, () => undefined);
    assert.deepEqual(await guard.request({ ...base, action: 'pay' }), { allowed: false });
    assert.equal(details().at(-1), 'no_recipient');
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
});
