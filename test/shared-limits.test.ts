/** Who uses up a limit that others need, and when. */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { base, limits, onEachStore, setup, signals, what, wrong } from './setup.js';
import { next } from './visitors.js';

const other = { ip: '2.2.2.2' };

onEachStore(({ storage, pass }) => {
  /** One request per address, and then a challenge. Three for everyone. */
  const capped = {
    level: 'open',
    // Not discreet, so the code is there as soon as the reply is.
    challenge: { discreet: false, issues: { max: 50, window: '1h' } },
    limits: [
      { per: 'ip', max: 1, window: '1h', onHit: 'escalate' },
      { per: 'action', max: 3, window: '1h' },
    ],
    escalation: { ip: { steps: ['challenge', 'block 1h'] } },
  } as const;
  const intent = { ...what, action: 'act' } as const;

  it('a challenged source leaves shared limits alone', async () => {
    const { raw } = setup(storage, { act: capped });
    assert.equal(next(await raw.request({ intent, signals })), 'allowed');
    for (let i = 0; i < 10; i++)
      assert.equal(next(await raw.request({ intent, signals })), 'challenge');
    for (const ip of ['a', 'b'])
      assert.equal(next(await raw.request({ intent, signals: { ip } })), 'allowed');
    assert.equal(next(await raw.request({ intent, signals: { ip: 'c' } })), 'wait', 'three in all');
  });

  it('it counts once it passes, so a shared limit still holds', async () => {
    const { raw, sent } = setup(storage, { act: capped });
    await raw.request({ intent, signals });
    const { challenge } = await raw.request({ intent, signals });
    const answer = sent[0]!.code;
    const right = { ...challenge!, answer };
    assert.equal(
      next(await raw.respond({ intent, signals, challenge: { ...right, answer: wrong(answer) } })),
      'challenge',
    );
    const all = await Promise.all(
      Array.from({ length: 4 }, () => raw.respond({ intent, signals, challenge: right })),
    );
    assert.equal(all.filter((r) => r.allowed).length, 1);
    // Two so far: the first request, and the answer. The wrong one and the repeats don't count.
    assert.equal(next(await raw.request({ intent, signals: { ip: 'a' } })), 'allowed');
    assert.equal(next(await raw.request({ intent, signals: { ip: 'b' } })), 'wait');
  });

  it('passing many challenges never goes past a shared limit', async () => {
    const { raw, sent } = setup(storage, { act: capped });
    const on = (n: number) => ({ ...intent, subject: `s${String(n)}` });
    await raw.request({ intent, signals });
    const held = [];
    for (let i = 0; i < 6; i++) held.push(await raw.request({ intent: on(i), signals }));
    const answers = [];
    for (const [i, { challenge }] of held.entries()) {
      const answer = sent.find((s) => s.id === challenge!.id)!.code;
      const answered = { ...challenge!, answer };
      answers.push(next(await raw.respond({ intent: on(i), signals, challenge: answered })));
    }
    // The first answer clears the source, and the others still know that they were not counted.
    assert.deepEqual(answers, ['allowed', 'allowed', 'wait', 'wait', 'wait', 'wait']);
  });

  it('a right answer that finds a shared limit full works once there is room', async () => {
    const { raw, sent, details } = setup(storage, {
      act: {
        ...capped,
        limits: [capped.limits[0], { per: 'action', max: 2, window: 300 }],
      },
    });
    await raw.request({ intent, signals });
    const { challenge } = await raw.request({ intent, signals });
    await raw.request({ intent, signals: other });
    const right = { ...challenge!, answer: sent[0]!.code };
    const full = await raw.respond({ intent, signals, challenge: right });
    assert.equal(next(full), 'wait');
    assert.equal(details().at(-1), 'window_full');
    await pass(330);
    assert.equal(next(await raw.respond({ intent, signals, challenge: right })), 'allowed');
  });

  it('what a sensitive request has already counted is not counted again', async () => {
    const { raw, sent } = setup(storage, {
      act: { challenge: {}, limits: [...limits, { per: 'action', max: 1, window: '1h' }] },
    });
    const { challenge } = await raw.request({ intent, signals });
    const right = { ...challenge!, answer: sent[0]!.code };
    assert.equal(next(await raw.respond({ intent, signals, challenge: right })), 'allowed');
  });

  it('bans and blocks on what is shared still stop a challenged source', async () => {
    const { raw, sent } = setup(storage, { act: capped });
    await raw.request({ intent, signals });
    await raw.block({ signal: 'action', value: 'act', duration: '1h' });
    assert.equal(next(await raw.request({ intent, signals })), 'wait');
    assert.equal(sent.length, 0);
  });

  it('observing counts as if everyone who is challenged would pass', async () => {
    const { raw, details } = setup(storage, {
      act: { ...capped, mode: 'observe', escalation: { ip: { steps: ['challenge'] } } },
    });
    for (let i = 0; i < 5; i++)
      assert.equal(next(await raw.request({ intent, signals: other })), 'allowed');
    assert.ok(details().includes('window_full'));
  });

  it('an outside limiter that is shared is asked only once the challenge is passed', async () => {
    let asked = 0;
    const limiter = { count: async () => ({ ok: ++asked < 3, retryMs: 5_000 }) };
    const { raw, sent } = setup(storage, {
      act: { ...capped, limits: [capped.limits[0], { per: 'action', limiter }] },
    });
    await raw.request({ intent, signals });
    const { challenge } = await raw.request({ intent, signals });
    await raw.request({ intent, signals, challenge });
    assert.equal(asked, 1);
    const right = { ...challenge!, answer: sent[0]!.code };
    assert.equal(next(await raw.respond({ intent, signals, challenge: right })), 'allowed');
    assert.equal(asked, 2);
  });

  it('the challenge id is a plain UUID, whatever led to it', async () => {
    const { raw } = setup(storage, { act: capped, pay: { limits, challenge: {} } });
    await raw.request({ intent, signals });
    const escalated = await raw.request({ intent, signals });
    const usual = await raw.request({ intent: { ...intent, action: 'pay' }, signals });
    for (const { challenge } of [escalated, usual])
      assert.match(
        challenge!.id,
        /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/,
      );
  });

  it('distinct: a subject counts from the last time it was seen', async () => {
    const { guard } = setup(storage, {
      look: { limits: [{ per: 'ip', count: 'distinct', max: 1, window: 400 }] },
    });
    const a = { ...base, action: 'look' as const };
    const b = { ...a, subject: 'r2' };
    assert.equal(next(await guard.request(a)), 'allowed');
    await pass(250);
    assert.equal(next(await guard.request(a)), 'allowed');
    await pass(250);
    assert.equal(next(await guard.request(b)), 'wait', 'both would be within one window');
    await pass(250);
    assert.equal(next(await guard.request(b)), 'allowed');
  });
});
