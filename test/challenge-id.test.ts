/** What a challenge id is worth, and for how long. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { base, limits, onEachStore, setup, signals, what, wrong } from './setup.js';
import { next } from './visitors.js';

onEachStore(({ storage, pass }) => {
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
    await pass(180);
    assert.equal(next(await guard.respond({ ...c, answer: sent[0]!.code })), 'stop');
    await guard.request(c);
    assert.equal((await guard.respond({ ...c, answer: sent[1]!.code })).allowed, true);
    await pass(130);
    assert.equal((await guard.request(c)).allowed, true);
    assert.equal(next(await guard.request({ ...c, action: 'strict' })), 'challenge');
  });
});
