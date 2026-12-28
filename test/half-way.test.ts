/** What a call answers when something fails, is slow or changes in the middle of it. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { memoryChallenge, memoryStorage } from '../src/adapters/memory.js';
import { createGuard } from '../src/index.js';
import type {
  ChallengePort,
  GuardEvent,
  GuardOptions,
  Limit,
  StoragePort,
  Strategy,
} from '../src/index.js';
import { secret, wrong } from './setup.js';
import { next } from './visitors.js';

const signals = { ip: '1.1.1.1' };
const ask = () => ({
  intent: {
    resource: 'account',
    subject: 'a',
    action: 'act' as const,
    metadata: { to: { email: 'new@example.com' } },
  },
  signals: { ...signals },
});

function setup({
  storage = memoryStorage(),
  delivery = async () => true,
  discreet = false,
  checking = async () => {},
  ...options
}: {
  storage?: StoragePort;
  /** What the provider does once the code is on its way. */
  delivery?: () => Promise<boolean>;
  discreet?: boolean;
  /** Before an answer is checked. */
  checking?: () => Promise<void>;
} & Pick<GuardOptions, 'timeoutMs'> = {}) {
  const codes: string[] = [];
  const events: GuardEvent[] = [];
  const warnings: string[] = [];
  const port = memoryChallenge({
    send: async ({ code }) => {
      codes.push(code);
      return delivery();
    },
  });
  const told: unknown[] = [];
  const by: ChallengePort = {
    ...port,
    issue: (asked) => {
      told.push(asked.challenge.metadata);
      return port.issue(asked);
    },
    verify: async (asked) => {
      await checking();
      return port.verify(asked);
    },
  };
  const rules: { grants: 'always' | 'challenged'; limits: [Limit, ...Limit[]]; maxTries: number } =
    {
      grants: 'challenged',
      limits: [{ per: 'ip', max: 1, window: '1h', onHit: 'escalate' }],
      maxTries: 3,
    };
  const guard = createGuard<'act'>({
    storage,
    secret,
    onEvent: ({ event }) => void events.push(event),
    logger: { log: ({ level, message }) => void (level === 'warn' && warnings.push(message)) },
    strategies: {
      act: async () => {
        await sleep(1);
        return {
          level: 'open',
          grants: rules.grants,
          limits: rules.limits,
          escalation: { ip: { steps: ['challenge'] } },
          challenge: { by, discreet, maxTries: rules.maxTries },
        } satisfies Strategy;
      },
    },
    ...options,
  });
  return {
    guard,
    rules,
    told,
    warnings,
    last: () => events.filter((e) => !e.step).at(-1)!,
    challenge: async () => {
      await guard.request(ask());
      const { challenge } = await guard.request(ask());
      assert.ok(challenge);
      const answer = (text: string) =>
        guard.respond({ ...ask(), challenge: { ...challenge, answer: text } });
      return {
        right: () => answer(codes.at(-1)!),
        wrong: () => answer(wrong(codes.at(-1)!)),
      };
    },
  };
}

/** Memory in which some of the calls go wrong, once `isOn`. */
function faulty(broken: Partial<StoragePort>) {
  const real = memoryStorage();
  const state = { isOn: false };
  const storage = new Proxy(real, {
    get: (all, name: keyof StoragePort) => (state.isOn && broken[name]) || all[name],
  });
  return { state, storage };
}
const fails = () => Promise.reject(new Error('storage down'));
const hangs = () => new Promise<never>(() => {});

describe('once the challenge has been exchanged for a grant', () => {
  for (const [what, broken] of Object.entries({
    'remembering the source': { put: fails },
    'clearing the penalty': { remove: fails },
  }))
    it(`the answer stands if ${what} fails, and the event says so`, async () => {
      const { state, storage } = faulty(broken);
      const { guard, challenge, last, warnings } = setup({ storage });
      const { right } = await challenge();
      state.isOn = true;
      const { allowed, grant } = await right();
      assert.equal(allowed, true);
      assert.deepEqual([last().outcome, last().detail], ['allowed', 'answer_correct']);
      assert.match(String(last().error), /storage down/);
      assert.deepEqual(warnings, ['guard act respond allowed']);
      state.isOn = false;
      assert.ok(grant);
      assert.deepEqual(await guard.redeem({ ...ask(), grant }), { allowed: true });
    });

  it('the answer stands if the time runs out', async () => {
    const { state, storage } = faulty({ put: hangs });
    const { challenge, last } = setup({ storage, timeoutMs: 300 });
    const { right } = await challenge();
    state.isOn = true;
    assert.equal((await right()).allowed, true);
    assert.equal(last().outcome, 'allowed');
  });

  it('nothing is remembered if the exchange itself failed', async () => {
    const put: string[] = [];
    const { state, storage } = faulty({
      passChallenge: fails,
      put: async ({ key }) => void put.push(key),
    });
    const { challenge } = setup({ storage });
    const { right } = await challenge();
    state.isOn = true;
    assert.equal(next(await right()), 'stop');
    assert.deepEqual(put, []);
  });
});

describe('a right answer whose receipt can not be stored', () => {
  it('still counts, though the provider would never call it right again', async () => {
    const { state, storage } = faulty({ createGrant: fails, uncount: fails });
    const { challenge } = setup({ storage });
    const { right } = await challenge();
    state.isOn = true;
    assert.equal((await right()).allowed, true);
  });
});

describe('a server that is suspended while it checks an answer', () => {
  it('loses its turn, and still only one answer is let through', async () => {
    let ahead = 0;
    const storage = memoryStorage({ now: () => Date.now() + ahead });
    const waiting: (() => void)[] = [];
    const checking = () => new Promise<void>((resolve) => void waiting.push(resolve));
    const { guard, challenge } = setup({ storage, checking });
    const { right } = await challenge();
    const first = right();
    while (waiting.length < 1) await sleep(5);
    ahead = 6_000;
    const second = right();
    while (waiting.length < 2) await sleep(5);
    waiting.forEach((go) => go());
    const all = await Promise.all([first, second]);
    const passed = all.filter((r) => r.allowed);
    assert.equal(passed.length, 1);
    const grant = passed[0]!.grant!;
    assert.deepEqual(await guard.redeem({ ...ask(), grant }), { allowed: true });
    assert.deepEqual(await guard.redeem({ ...ask(), grant }), { allowed: false });
  });
});

describe('a right answer that arrives before a discreet sending is confirmed', () => {
  it('is told and counted the same as a wrong one, and works afterwards', async () => {
    let confirm = () => {};
    const delivery = () =>
      new Promise<boolean>((resolve) => {
        confirm = () => resolve(true);
      });
    const { challenge, last } = setup({ delivery, discreet: true });
    const { right, wrong } = await challenge();
    const early = await right();
    assert.equal(last().detail, 'answer_wrong');
    assert.deepEqual(early, await wrong());
    confirm();
    await sleep(5);
    assert.equal((await right()).allowed, true);
  });
});

describe('what the caller changes during a call', () => {
  it('changes nothing in it', async () => {
    const { guard, told } = setup();
    await guard.request(ask());
    const asked = ask();
    const asking = guard.request(asked);
    asked.intent.metadata.to.email = 'other@example.com';
    asked.intent.subject = 'b';
    asked.signals.ip = '2.2.2.2';
    const { challenge } = await asking;
    assert.ok(challenge, 'counted for the ip that was passed');
    assert.deepEqual(told, [{ to: { email: 'new@example.com' } }]);
  });

  it('changes nothing between the two halves of run', async () => {
    const { guard, rules } = setup();
    rules.grants = 'always';
    const asked = ask();
    const running = guard.run({ ...asked, act: () => 'done' });
    asked.intent.metadata.to.email = 'other@example.com';
    asked.intent.subject = 'b';
    asked.signals.ip = '2.2.2.2';
    assert.deepEqual(await running, { allowed: true, result: 'done' });
  });

  it('is still refused if it could not be hashed', async () => {
    const { guard } = setup();
    const { intent } = ask();
    const metadata = { at: new Date() } as never;
    await assert.rejects(guard.request({ intent: { ...intent, metadata }, signals }), /plain JSON/);
  });
});

describe('rules that change while a challenge is open', () => {
  it('apply to the answer: a new shared limit counts it, and can make it wait', async () => {
    const { guard, rules, challenge } = setup();
    const { right } = await challenge();
    rules.limits = [...rules.limits, { per: 'action', max: 1, window: '1h' }];
    await guard.request({ ...ask(), signals: { ip: '2.2.2.2' } });
    assert.equal(next(await right()), 'wait');
    rules.limits = [rules.limits[0]];
    assert.equal(next(await right()), 'allowed');
  });

  it('count what was counted at the request no second time', async () => {
    const { rules, challenge } = setup();
    const { right } = await challenge();
    rules.limits = [...rules.limits, { per: 'subject', max: 1, window: '1d' }];
    assert.equal(next(await right()), 'allowed');
  });

  it('apply to the tries that are left', async () => {
    const { rules, challenge } = setup();
    const { wrong } = await challenge();
    assert.equal(next(await wrong()), 'challenge');
    rules.maxTries = 2;
    assert.equal(next(await wrong()), 'stop');
  });
});
