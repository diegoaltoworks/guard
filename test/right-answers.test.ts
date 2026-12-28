/** A right answer that must wait for room still works afterwards, whichever port checks it. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { localIssuer } from '../src/adapters/local-issuer.js';
import { memoryChallenge, memoryStorage } from '../src/adapters/memory.js';
import { storedCode } from '../src/adapters/stored-code.js';
import { createGuard } from '../src/index.js';
import type {
  ChallengePort,
  GuardEvent,
  GuardOptions,
  Limit,
  LimiterPort,
  Signals,
  StoragePort,
  StrategiesPort,
} from '../src/index.js';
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

function setup(
  storage: StoragePort,
  shared: readonly Limit[],
  make = kinds['localIssuer']!,
  options: Pick<GuardOptions, 'background' | 'timeoutMs'> = {},
) {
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
  const live = { shared };
  const strategies: StrategiesPort<'act'> = {
    get: () => ({
      level: 'open',
      limits: [{ per: 'ip', max: 1, window: '1h', onHit: 'escalate' }, ...live.shared],
      escalation: { ip: { steps: ['challenge'] } },
      challenge: { by, discreet: false, maxTries: 3 },
    }),
  };
  const prefix = randomUUID();
  const start = () =>
    createGuard({
      storage,
      secret,
      prefix,
      onEvent: ({ event }) => void events.push(event),
      strategies,
      ...options,
    });
  const guard = start();
  const copy = start();
  return {
    guard,
    checks,
    /** Changes the rules while the guards run. */
    change: (limits: readonly Limit[]) => void (live.shared = limits),
    last: () => events.filter((e) => !e.step).at(-1)?.detail,
    details: () => events.map((e) => e.detail),
    /** A challenge that has been sent, and how to answer it. */
    challenge: async (asking: Signals = signals) => {
      await guard.request({ intent, signals: asking });
      const { challenge } = await guard.request({ intent, signals: asking });
      const code = sent.at(-1)!;
      const answer = (text: string, over = {}) =>
        guard.respond({ intent, signals, challenge: { ...challenge!, answer: text }, ...over });
      return {
        right: () => answer(code),
        /** The same answer, sent to another server. */
        rightElsewhere: () =>
          copy.respond({ intent, signals, challenge: { ...challenge!, answer: code } }),
        wrong: () => answer(wrong(code)),
        answer,
        code,
      };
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

  describe('right answers that arrive together, at two servers', () => {
    /** Slow enough that every answer has arrived before the first is checked. */
    const slowly =
      (make: (send: Send) => ChallengePort) =>
      (send: Send): ChallengePort => {
        const port = make(send);
        return {
          ...port,
          verify: async (asked) => {
            const isRight = await port.verify(asked);
            await sleep(30);
            return isRight;
          },
        };
      };
    const limits = { 'with nothing left to count': [], 'with a shared limit left': brief };
    for (const [name, make] of Object.entries(kinds))
      for (const [when, shared] of Object.entries(limits))
        it(`${name}: one is let through, and none is wrong, ${when}`, async () => {
          const { challenge, details } = setup(storage, shared, slowly(make));
          const { right, rightElsewhere, wrong } = await challenge();
          // So that a duplicate has the last try.
          await wrong();
          const before = details().length;
          const all = await Promise.all([right(), rightElsewhere(), right(), rightElsewhere()]);
          assert.equal(all.filter((r) => r.allowed).length, 1);
          const seen = details().slice(before);
          assert.ok(!seen.includes('answer_wrong') && !seen.includes('answer_exhausted'));
        });
  });

  it('an answer whose time is up stops waiting for its turn', async () => {
    const make = (send: Send): ChallengePort => {
      const port = kinds['memoryChallenge']!(send);
      let isFirst = true;
      return {
        ...port,
        verify: async (asked) => {
          if (isFirst) await sleep(900);
          isFirst = false;
          return port.verify(asked);
        },
      };
    };
    const { challenge, checks } = setup(storage, [], make, { timeoutMs: 600 });
    const { wrong } = await challenge();
    const all = await Promise.all([wrong(), wrong()]);
    assert.deepEqual(all.map(next), ['stop', 'stop']);
    await sleep(600);
    assert.equal(checks.count, 1);
  });

  it('a background that throws changes no answer', async () => {
    for (const background of [
      () => {
        throw new Error('no context');
      },
      () => Promise.reject(new Error('no context')) as never,
    ]) {
      const { challenge } = setup(storage, [], kinds['storedCode'], { background });
      const { right } = await challenge();
      assert.equal(next(await right()), 'allowed');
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

    describe('when the rules change while an answer waits', () => {
      /** Counted in the first limiter, and waiting for the shared limit. */
      async function waiting(first: LimiterPort) {
        const t = setup(storage, [...brief, { per: 'action', limiter: first }]);
        const answers = await t.challenge();
        await fill(t.guard);
        assert.equal(next(await answers.right()), 'wait');
        return { ...t, ...answers };
      }

      it('a limiter that is new is asked', async () => {
        const [a, b] = [limiter(), limiter(0)];
        const { change, right } = await waiting(a.port);
        change([{ per: 'action', limiter: b.port }]);
        assert.equal(next(await right()), 'wait');
        assert.equal(b.state.asked, 1);
      });

      it('a limiter that has moved is not asked again', async () => {
        const [a, b] = [limiter(), limiter()];
        const { change, right } = await waiting(a.port);
        const before = a.state.asked;
        change([
          { per: 'action', limiter: b.port },
          { per: 'action', limiter: a.port },
        ]);
        assert.equal(next(await right()), 'allowed');
        assert.deepEqual([a.state.asked - before, b.state.asked], [0, 1]);
      });

      it('an id says that a limiter made again is the same one, or is not', async () => {
        for (const [id, asked] of [
          ['100 a minute', 0],
          ['5 a minute', 1],
        ] as const) {
          const [a, b] = [limiter(), limiter()];
          const { change, right } = await waiting({ ...a.port, id: '100 a minute' });
          change([{ per: 'action', limiter: { ...b.port, id } }]);
          assert.equal(next(await right()), 'allowed');
          assert.equal(b.state.asked, asked, id);
        }
      });
    });

    it('is asked again for a signal with another value', async () => {
      const { state, port } = limiter();
      const { guard, challenge } = setup(storage, [...brief, { per: 'client', limiter: port }]);
      const { answer, code } = await challenge({ ...signals, client: 'a' });
      await guard.request({ intent, signals: { ip: '2.2.2.2', client: 'c' } });
      const from = (client: string) => answer(code, { signals: { ...signals, client } });
      const before = state.asked;
      for (const client of ['a', 'a', 'b']) assert.equal(next(await from(client)), 'wait');
      assert.equal(state.asked - before, 2);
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

describe('the turn of an answer', () => {
  it('lasts as long as a slow limiter takes, so nothing is counted twice', async () => {
    // Twice as fast as the real time, so a turn that is not renewed runs out half way.
    const storage = memoryStorage({ now: () => Date.now() * 2 });
    let asked = 0;
    let takes = 0;
    const slow = {
      count: async () => {
        asked++;
        await sleep(takes);
        return { ok: true, retryMs: 0 };
      },
    };
    const { challenge } = setup(storage, [{ per: 'client', limiter: slow }]);
    const { answer, code } = await challenge({ ...signals, client: 'a' });
    const before = asked;
    takes = 3_500;
    const right = () => answer(code, { signals: { ...signals, client: 'a' } });
    const all = await Promise.all([right(), right()]);
    assert.equal(all.filter((r) => r.allowed).length, 1);
    assert.equal(asked - before, 1);
  });

  it('is not taken for a challenge that does not exist', async () => {
    const storage = memoryStorage();
    const judged: string[] = [];
    const spied: StoragePort = {
      ...storage,
      judge: (input) => {
        judged.push(input.mode);
        return storage.judge(input);
      },
    };
    const { guard, last } = setup(spied, []);
    const challenge = { id: randomUUID(), answer: '1' };
    assert.equal(next(await guard.respond({ intent, signals, challenge })), 'stop');
    assert.equal(last(), 'answer_missing');
    assert.ok(!judged.includes('request'));
  });
});
