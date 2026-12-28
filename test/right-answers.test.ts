/** A right answer that must wait for room still works afterwards, whichever port checks it. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { localIssuer } from '../src/adapters/local-issuer.js';
import { memoryChallenge } from '../src/adapters/memory.js';
import { storedCode } from '../src/adapters/stored-code.js';
import { createGuard } from '../src/index.js';
import type { ChallengePort, GuardEvent, Limit, StoragePort } from '../src/index.js';
import { onEachStore, secret, what, wrong } from './setup.js';
import { next } from './visitors.js';

type Send = (message: { code: string }) => Promise<boolean>;

const kinds: Record<string, (send: Send) => ChallengePort> = {
  localIssuer: (send) => localIssuer({ secret, send }),
  memoryChallenge: (send) => memoryChallenge({ send }),
  storedCode: (send) => {
    const rows = new Map<string, { codeHash: string; expiresAt: Date }>();
    return storedCode({
      secret,
      send,
      store: {
        save: async ({ id, ...row }) => void rows.set(id, row),
        find: async ({ id }) => rows.get(id),
        remove: async ({ id }) => void rows.delete(id),
      },
    });
  },
  'a provider that uses up the code when it checks it': (send) => {
    const codes = new Map<string, string>();
    return {
      issue: async ({ challenge: { id } }) => {
        codes.set(id, '123456');
        return send({ code: '123456' });
      },
      verify: async ({ challenge: { id }, answer }) => codes.get(id) === answer && codes.delete(id),
    };
  },
};

const intent = { ...what, action: 'act' } as const;
const signals = { ip: '1.1.1.1' };

function setup(storage: StoragePort, shared: readonly Limit[], make = kinds['localIssuer']!) {
  const sent: string[] = [];
  const events: GuardEvent[] = [];
  const checks = { count: 0 };
  const port = make(async ({ code }) => sent.push(code) > 0);
  const by: ChallengePort = {
    ...port,
    verify: async (asked) => {
      checks.count++;
      return port.verify(asked);
    },
  };
  const guard = createGuard({
    storage,
    secret,
    prefix: randomUUID(),
    onEvent: ({ event }) => void events.push(event),
    strategies: {
      act: {
        level: 'open',
        limits: [{ per: 'ip', max: 1, window: '1h', onHit: 'escalate' }, ...shared],
        escalation: { ip: { steps: ['challenge'] } },
        challenge: { by, discreet: false, maxTries: 3 },
      },
    },
  });
  return {
    guard,
    checks,
    last: () => events.filter((e) => !e.step).at(-1)?.detail,
    details: () => events.map((e) => e.detail),
    /** A challenge that has been sent, and how to answer it. */
    challenge: async () => {
      await guard.request({ intent, signals });
      const { challenge } = await guard.request({ intent, signals });
      const code = sent.at(-1)!;
      const answer = (text: string, over = {}) =>
        guard.respond({ intent, signals, challenge: { ...challenge!, answer: text }, ...over });
      return { right: () => answer(code), wrong: () => answer(wrong(code)), answer, code };
    },
  };
}

onEachStore(({ storage, pass }) => {
  /** Two for everyone, so that one more caller fills it. */
  const brief = [{ per: 'action', max: 2, window: 1_500 }] as const;
  const fill = (guard: ReturnType<typeof setup>['guard']) =>
    guard.request({ intent, signals: { ip: '2.2.2.2' } });

  for (const [name, make] of Object.entries(kinds)) {
    describe(name, () => {
      it('a right answer works once there is room, and only once', async () => {
        const { guard, challenge, checks } = setup(storage, brief, make);
        const { right } = await challenge();
        await fill(guard);
        assert.equal(next(await right()), 'wait');
        await pass(1_600);
        assert.equal(next(await right()), 'allowed');
        assert.equal(checks.count, 1, 'the port is not asked twice');
        assert.equal(next(await right()), 'stop');
      });

      it('waiting uses up no tries, even on the last one', async () => {
        const { guard, challenge } = setup(storage, brief, make);
        const { right, wrong } = await challenge();
        await fill(guard);
        for (let i = 0; i < 2; i++) assert.equal(next(await wrong()), 'challenge');
        for (let i = 0; i < 6; i++) assert.equal(next(await right()), 'wait');
        await pass(1_600);
        assert.equal(next(await right()), 'allowed');
      });
    });
  }

  it('once an answer is known to be right, others still need tries of their own', async () => {
    const { guard, challenge } = setup(storage, brief);
    const { right, wrong } = await challenge();
    await fill(guard);
    await wrong();
    await wrong();
    assert.equal(next(await right()), 'wait');
    assert.equal(next(await wrong()), 'stop', 'no tries are left');
  });

  it('a waiting answer gives nobody more guesses', async () => {
    const { guard, challenge, checks } = setup(storage, brief);
    const { right, wrong } = await challenge();
    await fill(guard);
    await wrong();
    await wrong();
    // On the last try, so the challenge is still there with no tries left.
    assert.equal(next(await right()), 'wait');
    const all = await Promise.all(Array.from({ length: 20 }, wrong));
    assert.ok(all.every((r) => next(r) === 'stop'));
    await pass(1_600);
    // A third wrong guess was one too many, so a guess that is right comes too late.
    assert.equal(next(await right()), 'stop');
    assert.equal(checks.count, 3);
  });

  it('an answer for another intent uses up nothing', async () => {
    const { guard, challenge } = setup(storage, brief);
    const { answer, right, code } = await challenge();
    await fill(guard);
    for (let i = 0; i < 5; i++)
      assert.equal(next(await answer(code, { intent: { ...intent, subject: 'r2' } })), 'stop');
    assert.equal(next(await right()), 'wait');
  });

  it('right answers that arrive together are never taken for wrong ones', async () => {
    for (const name of ['localIssuer', 'memoryChallenge', 'storedCode']) {
      const { challenge, details } = setup(storage, brief, kinds[name]);
      const { right } = await challenge();
      const all = await Promise.all([right(), right(), right()]);
      assert.equal(all.filter((r) => r.allowed).length, 1, name);
      assert.ok(!details().includes('answer_wrong'), name);
    }
  });

  it('it is right for that intent only', async () => {
    const { guard, challenge, last } = setup(storage, brief);
    const { answer, right, code } = await challenge();
    await fill(guard);
    assert.equal(next(await right()), 'wait');
    await pass(1_600);
    assert.equal(next(await answer(code, { intent: { ...intent, subject: 'r2' } })), 'stop');
    assert.equal(last(), 'intent_changed');
    assert.equal(next(await right()), 'allowed');
  });

  describe('an outside limiter that is asked once the challenge is passed', () => {
    function limiter(room = Infinity) {
      const state = { asked: 0, room, fail: false };
      return {
        state,
        port: {
          count: async () => {
            await sleep(5);
            state.asked++;
            if (state.fail) throw new Error('limiter down');
            return { ok: state.asked <= state.room, retryMs: 1_000 };
          },
        },
      };
    }

    it('counts one challenge once, however many answers arrive together', async () => {
      const { state, port } = limiter();
      const { challenge } = setup(storage, [{ per: 'action', limiter: port }]);
      const { right } = await challenge();
      const before = state.asked;
      const all = await Promise.all([right(), right(), right()]);
      assert.equal(all.filter((r) => r.allowed).length, 1);
      assert.equal(state.asked - before, 1);
    });

    it('counts it once when another limit made the answer wait', async () => {
      const { state, port } = limiter();
      const { guard, challenge } = setup(storage, [...brief, { per: 'action', limiter: port }]);
      const { right } = await challenge();
      await fill(guard);
      const before = state.asked;
      assert.equal(next(await right()), 'wait');
      assert.equal(next(await right()), 'wait');
      await pass(1_600);
      assert.equal(next(await right()), 'allowed');
      assert.equal(state.asked - before, 1);
    });

    it('is asked again after it was full, and never skipped', async () => {
      const { state, port } = limiter(1);
      const { challenge } = setup(storage, [{ per: 'action', limiter: port }]);
      const { right } = await challenge();
      const all = await Promise.all([right(), right()]);
      assert.deepEqual(all.map(next), ['wait', 'wait']);
      state.room = Infinity;
      assert.equal(next(await right()), 'allowed');
    });

    it('refuses while it is down, and the answer still works afterwards', async () => {
      const { state, port } = limiter();
      const { challenge, last } = setup(storage, [{ per: 'action', limiter: port }]);
      const { right, wrong } = await challenge();
      await wrong();
      await wrong();
      state.fail = true;
      assert.equal(next(await right()), 'stop');
      assert.equal(last(), 'storage_error');
      state.fail = false;
      assert.equal(next(await right()), 'allowed');
    });

    it('two limiters are each counted once', async () => {
      const [a, b] = [limiter(), limiter(1)];
      const { challenge } = setup(storage, [
        { per: 'action', limiter: a.port },
        { per: 'action', limiter: b.port },
      ]);
      const { right } = await challenge();
      const before = a.state.asked;
      assert.equal(next(await right()), 'wait');
      b.state.room = Infinity;
      assert.equal(next(await right()), 'allowed');
      assert.equal(a.state.asked - before, 1);
    });
  });
});
