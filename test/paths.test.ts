import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { memoryStorage } from '../src/adapters/memory.js';
import { localIssuer } from '../src/adapters/local-issuer.js';
import { createGuard } from '../src/index.js';
import { next, visitors } from './visitors.js';
import type {
  ChallengePort,
  Escalation,
  GuardEvent,
  OpenStrategy,
  Result,
  SensitiveStrategy,
  Strategy,
} from '../src/index.js';

type Exit = [id: string, words: string, result: string, detail?: string];
type Step = [call: string, exit: string, note: string, more?: { via?: string[]; shadow?: string }];
interface MapFile {
  calls: Record<string, { rows: [string, string, string, Exit[]][] }>;
  paths: { id: string; title: string; steps: Step[] }[];
}
const map = (await import(pathToFileURL('tools/map.mjs').href)) as MapFile;
const secret = 'test-secret-test-secret-test-secret';

/** A guard whose clock, strategy, storage and sender the test controls. */
function world() {
  let clock = 1_000_000;
  let events: GuardEvent[] = [];
  const codes: string[] = [];
  const w = {
    strategy: undefined as Strategy | undefined,
    down: false,
    sendFails: false,
    nobody: false,
    checkerDown: false,
  };
  const real = memoryStorage({ now: () => clock });
  const storage = new Proxy(real, {
    get: (t, k) =>
      w.down
        ? async () => {
            throw new Error('down');
          }
        : t[k as keyof typeof t],
  });
  const code = localIssuer({
    secret,
    send: async (m) => {
      if (w.sendFails) throw new Error('mail');
      return codes.push(m.code) > 0 && !w.nobody;
    },
  });
  const by: ChallengePort = {
    issue: (what) => code.issue(what),
    verify: async (what) => {
      if (w.checkerDown) throw new Error('checker');
      return code.verify(what);
    },
  };
  const strategies = {
    get: () => {
      if (!w.strategy) throw new Error('flags');
      return w.strategy;
    },
  };
  const guard = visitors(
    createGuard<'change'>({
      storage,
      secret,
      strategies,
      challenges: { by },
      limiters: { full: { count: async () => ({ ok: false, retryMs: 5_000 }) } },
      onEvent: ({ event }) => void events.push(event),
    }),
  );
  const intent = (over: object = {}) => ({
    resource: 'order',
    subject: 'A',
    action: 'change' as const,
    metadata: { to: 'X' },
    signals: { ip: '1' },
    ...over,
  });
  const record = async (call: string, run: () => Promise<Result | undefined>) => {
    await new Promise((r) => setImmediate(r));
    events = [];
    const result = await run();
    await new Promise((r) => setImmediate(r));
    return { call, result: result && next(result), details: events.map((e) => e.detail as string) };
  };
  return Object.assign(w, {
    guard,
    codes,
    intent,
    later: (ms: number) => {
      clock += ms;
    },
    request: (over?: object) => record('request', () => guard.request(intent(over))),
    respond: (answer = codes.at(-1)!, over?: object) =>
      record('respond', () => guard.respond({ ...intent(over), answer })),
    redeem: (over?: object) => record('redeem', () => guard.redeem(intent(over))),
    report: () =>
      record('report', async () => {
        await guard.reportFailure(intent());
        return undefined;
      }),
  });
}
type World = ReturnType<typeof world>;
type Seen = Awaited<ReturnType<World['request']>>;
const limits: Strategy['limits'] = [{ per: 'ip', max: 90, window: '1m' }];
const open = (more: Partial<OpenStrategy> = {}): OpenStrategy => ({
  level: 'open',
  limits,
  challenge: { by: 'by' },
  ...more,
});
const sensitive = (more: Partial<SensitiveStrategy> = {}): SensitiveStrategy => ({
  level: 'sensitive',
  limits,
  challenge: { by: 'by' },
  ...more,
});
const climb = (...steps: Escalation['steps']) =>
  open({
    limits: [{ per: 'ip', max: 1, window: '1m', onHit: 'escalate' }],
    escalation: { ip: { steps } },
  });
const shared = { per: 'action', max: 2, window: '1m' } as const;
const guarded = open({
  limits: [...limits, { per: 'subject', max: 1, window: '1m', onHit: 'protect' }],
});
const wrong = (code: string) => (code === '000000' ? '000001' : '000000');
/** Sends a code, and answers it. */
const proved = async (w: World) => {
  w.strategy = sensitive();
  return [await w.request(), await w.respond()];
};
const first = async (w: World, s: Strategy) => {
  w.strategy = s;
  await w.request({ visitor: 'earlier' });
};

const run: Record<string, (w: World) => Promise<Seen[]>> = {
  'enforce-open': async (w) => {
    w.strategy = open();
    return [await w.request(), await w.redeem()];
  },
  'enforce-sensitive': async (w) => [...(await proved(w)), await w.redeem()],
  observe: async (w) => {
    w.strategy = sensitive({ mode: 'observe' });
    return [await w.request(), await w.redeem()];
  },
  off: async (w) => {
    w.strategy = sensitive({ mode: 'off' });
    return [await w.request(), await w.redeem()];
  },
  closed: async (w) => {
    w.strategy = sensitive({ mode: 'closed' });
    return [await w.request()];
  },
  'to-off': async (w) => {
    w.strategy = sensitive();
    const a = await w.request();
    w.strategy = sensitive({ mode: 'off' });
    return [a, await w.respond('no'), await w.redeem()];
  },
  'to-observe': async (w) => {
    w.strategy = sensitive();
    const a = await w.request();
    w.strategy = sensitive({ mode: 'observe' });
    return [a, await w.respond('no'), await w.redeem()];
  },
  'closed-before-respond': async (w) => {
    w.strategy = sensitive();
    const a = await w.request();
    w.strategy = sensitive({ mode: 'closed' });
    return [a, await w.respond()];
  },
  'closed-before-redeem': async (w) => {
    const a = await proved(w);
    w.strategy = sensitive({ mode: 'closed' });
    return [...a, await w.redeem()];
  },
  'no-strategy': async (w) => [await w.request()],
  banned: async (w) => {
    w.strategy = open();
    await w.guard.ban({ signal: 'ip', value: '1' });
    return [await w.request()];
  },
  blocked: async (w) => {
    w.strategy = open();
    await w.guard.block({ signal: 'ip', value: '1', duration: '1h' });
    return [await w.request()];
  },
  'signal-missing': async (w) => {
    w.strategy = open();
    return [await w.request({ signals: {} })];
  },
  'respond-missing': async (w) => {
    w.strategy = sensitive();
    const a = await w.request();
    return [a, await w.respond(undefined, { signals: {} })];
  },
  'redeem-missing': async (w) => {
    const a = await proved(w);
    const c = await w.redeem({ signals: {} });
    assert.equal((await w.redeem()).result, 'allowed', 'the grant is kept');
    return [...a, c];
  },
  'storage-down': async (w) => {
    w.strategy = open();
    w.down = true;
    return [await w.request()];
  },
  'storage-down-allowed': async (w) => {
    w.strategy = open({ onStorageError: 'allowed' });
    w.down = true;
    return [await w.request()];
  },
  'limit-wait': async (w) => {
    await first(w, open({ limits: [{ per: 'ip', max: 1, window: '1m' }] }));
    return [await w.request()];
  },
  'limit-external': async (w) => {
    w.strategy = open({ limits: [{ per: 'ip', limiter: 'full' }] });
    return [await w.request()];
  },
  'step-wait': async (w) => {
    await first(w, climb('wait 30s', 'block 1h'));
    return [await w.request()];
  },
  'step-challenge': async (w) => {
    await first(w, climb('challenge', 'block 1h'));
    return [await w.request(), await w.respond(), await w.redeem()];
  },
  'shared-full': async (w) => {
    const strategy = climb('challenge', 'block 1h');
    await first(w, { ...strategy, limits: [...strategy.limits, shared] });
    const a = await w.request();
    await w.request({ visitor: 'other', signals: { ip: '2' } });
    const b = await w.respond();
    w.later(60_001);
    assert.equal((await w.respond()).result, 'allowed', 'the same answer works later');
    return [a, b];
  },
  'step-block': async (w) => {
    await first(w, climb('block 1h'));
    return [await w.request()];
  },
  'step-ban': async (w) => {
    await first(w, climb('ban 1d'));
    return [await w.request()];
  },
  protect: async (w) => {
    await first(w, guarded);
    return [await w.request(), await w.respond(), await w.redeem()];
  },
  'still-waiting': async (w) => {
    await first(w, climb('wait 30s', 'block 1h'));
    await w.request();
    return [await w.request()];
  },
  burst: async (w) => {
    await first(w, climb('wait 30s', 'challenge', 'block 1h'));
    for (let i = 0; i < 20; i++) await w.request();
    return [await w.request()];
  },
  persist: async (w) => {
    await first(w, climb('challenge', 'block 1h'));
    for (let i = 0; i < 50; i++) {
      await w.request();
      w.later(10_000);
    }
    return [await w.request()];
  },
  'challenge-open': async (w) => {
    await first(w, climb('challenge', 'block 1h'));
    await w.request();
    return [await w.request(), await w.respond(), await w.redeem()];
  },
  'grant-held': async (w) => {
    await proved(w);
    return [await w.request(), await w.redeem()];
  },
  'no-recipient': async (w) => {
    w.strategy = sensitive();
    w.nobody = true;
    return [await w.request()];
  },
  decoy: async (w) => {
    await first(w, guarded);
    w.nobody = true;
    return [await w.request(), await w.respond()];
  },
  'already-sent': async (w) => {
    w.strategy = sensitive();
    const seen = [await w.request(), await w.request()];
    assert.equal(w.codes.length, 1);
    return [...seen, await w.respond(), await w.redeem()];
  },
  replaced: async (w) => {
    w.strategy = sensitive();
    const seen = [await w.request(), await w.request({ metadata: { to: 'Y' } })];
    assert.equal(w.codes.length, 2);
    return [...seen, await w.respond(w.codes[0])];
  },
  'lost-id': async (w) => {
    w.strategy = sensitive();
    const seen = [await w.request(), await w.request({ visitor: 'without it' })];
    assert.equal(w.codes.length, 2);
    return [
      ...seen,
      await w.respond(undefined, { visitor: 'without it' }),
      await w.redeem({ visitor: 'without it' }),
    ];
  },
  'too-many-codes': async (w) => {
    w.strategy = sensitive();
    for (let i = 0; i < 3; i++) await w.request({ visitor: `other${i}` });
    return [await w.request()];
  },
  'send-failed': async (w) => {
    w.strategy = sensitive();
    w.sendFails = true;
    return [await w.request()];
  },
  'wrong-then-right': async (w) => {
    w.strategy = sensitive();
    return [
      await w.request(),
      await w.respond(wrong(w.codes[0]!)),
      await w.respond(),
      await w.redeem(),
    ];
  },
  'out-of-tries': async (w) => {
    w.strategy = sensitive({ challenge: { by: 'by', maxTries: 1 } });
    return [await w.request(), await w.respond(wrong(w.codes[0]!))];
  },
  'code-expired': async (w) => {
    w.strategy = sensitive();
    const a = await w.request();
    w.later(300_001);
    return [a, await w.respond()];
  },
  'respond-banned': async (w) => {
    w.strategy = sensitive();
    const a = await w.request();
    await w.guard.ban({ signal: 'ip', value: '1' });
    return [a, await w.respond()];
  },
  'respond-blocked': async (w) => {
    w.strategy = sensitive();
    const a = await w.request();
    await w.guard.block({ signal: 'ip', value: '1', duration: '1h' });
    return [a, await w.respond()];
  },
  'respond-storage-down': async (w) => {
    w.strategy = sensitive();
    const a = await w.request();
    w.down = true;
    return [a, await w.respond()];
  },
  'checker-down': async (w) => {
    w.strategy = sensitive();
    const a = await w.request();
    w.checkerDown = true;
    return [a, await w.respond()];
  },
  'used-twice': async (w) => [...(await proved(w)), await w.redeem(), await w.redeem()],
  'open-used-twice': async (w) => {
    await first(w, climb('challenge', 'block 1h'));
    return [await w.request(), await w.respond(), await w.redeem(), await w.redeem()];
  },
  'grant-each-time': async (w) => {
    w.strategy = open({ grants: 'always' });
    return [await w.request(), await w.redeem()];
  },
  'grant-left-out': async (w) => {
    w.strategy = open({ grants: 'always' });
    return [await w.request(), await w.redeem({ visitor: 'without it' })];
  },
  'details-changed': async (w) => [...(await proved(w)), await w.redeem({ metadata: { to: 'Y' } })],
  'grant-late': async (w) => {
    const a = await proved(w);
    w.later(600_001);
    return [...a, await w.redeem()];
  },
  'now-protected': async (w) => {
    w.strategy = guarded;
    const a = await w.request();
    await w.request({ visitor: 'other' });
    return [a, await w.redeem()];
  },
  'redeem-banned': async (w) => {
    const a = await proved(w);
    await w.guard.ban({ signal: 'ip', value: '1' });
    return [...a, await w.redeem()];
  },
  'redeem-blocked': async (w) => {
    const a = await proved(w);
    await w.guard.block({ signal: 'ip', value: '1', duration: '1h' });
    const c = await w.redeem();
    await w.guard.unblock({ signal: 'ip', value: '1' });
    assert.equal((await w.redeem()).result, 'allowed', 'the grant is kept');
    return [...a, c];
  },
  'redeem-waiting': async (w) => {
    w.strategy = climb('wait 30s', 'block 1h');
    const a = await w.request();
    await w.request({ visitor: 'other' });
    return [a, await w.redeem()];
  },
  'redeem-storage-down': async (w) => {
    const a = await proved(w);
    w.down = true;
    return [...a, await w.redeem()];
  },
  'failure-counted': async (w) => {
    w.strategy = open({
      limits: [{ per: 'ip', count: 'failures', max: 3, window: '1m', onHit: 'escalate' }],
      escalation: { ip: { steps: ['wait 30s'] } },
    });
    return [await w.request(), await w.report()];
  },
  'failure-escalates': async (w) => {
    w.strategy = open({
      limits: [{ per: 'ip', count: 'failures', max: 1, window: '1m', onHit: 'escalate' }],
      escalation: { ip: { steps: ['wait 30s'] } },
    });
    const seen = [await w.request(), await w.report()];
    assert.equal((await w.request()).result, 'wait');
    return seen;
  },
  'failure-protects': async (w) => {
    w.strategy = open({
      limits: [{ per: 'subject', count: 'failures', max: 1, window: '1m', onHit: 'protect' }],
    });
    const seen = [await w.request(), await w.report()];
    assert.equal((await w.request({ visitor: 'other' })).result, 'challenge');
    return seen;
  },
};

const exitOf = (call: string, name: string): Exit => {
  const [row, id] = name.split('.');
  const exit = map.calls[call]!.rows.find((r) => r[0] === row)?.[3].find((e) => e[0] === id);
  assert.ok(exit, `${call} has no exit ${name}`);
  return exit;
};

describe('every path on the map', () => {
  for (const { id, title, steps } of map.paths) {
    it(title, async () => {
      assert.ok(run[id], `nothing runs ${id}`);
      const seen = await run[id](world());
      assert.deepEqual(
        seen.map((s) => s.call),
        steps.map((s) => s[0]),
      );
      steps.forEach(([call, name, , more], i) => {
        const [, , result, detail] = exitOf(call, name);
        if (call !== 'report') assert.equal(seen[i]!.result, result, `${call} ${name}`);
        for (const d of [detail, ...(more?.via ?? []).map((v) => exitOf(call, v)[3])]) {
          if (d)
            assert.ok(
              seen[i]!.details.includes(d),
              `${call} ${name}: expected ${d}, saw ${seen[i]!.details}`,
            );
        }
      });
    });
  }

  it('leaves no answer without a picture', () => {
    const drawn = new Set(
      map.paths.flatMap((p) =>
        p.steps.flatMap(([c, e, , more]) => [e, ...(more?.via ?? [])].map((x) => `${c} ${x}`)),
      ),
    );
    const all = Object.entries(map.calls).flatMap(([c, { rows }]) =>
      rows.flatMap((r) => r[3].map((e) => `${c} ${r[0]}.${e[0]}`)),
    );
    assert.deepEqual(
      all.filter((x) => !drawn.has(x)),
      [],
    );
    assert.deepEqual(
      Object.keys(run).filter((id) => !map.paths.some((p) => p.id === id)),
      [],
    );
  });

  it('shows every detail that ends a call', () => {
    const known = new Set(
      Object.values(map.calls).flatMap(({ rows }) => rows.flatMap((r) => r[3].map((e) => e[3]))),
    );
    for (const d of [
      'mode_off',
      'mode_observe',
      'mode_closed',
      'strategy_error',
      'storage_error',
      'ban_active',
      'block_active',
      'wait_active',
      'burst',
      'window_full',
      'external_limit',
      'wait_started',
      'block_started',
      'ban_started',
      'no_recipient',
      'decoy_issued',
      'challenge_pending',
      'issue_limit',
      'issue_error',
      'challenge_issued',
      'answer_missing',
      'intent_changed',
      'answer_correct',
      'answer_wrong',
      'answer_exhausted',
      'verify_error',
      'grant_not_needed',
      'grant_redeemed',
      'grant_issued',
      'no_grant',
      'failure_recorded',
      'protect_started',
    ])
      assert.ok(known.has(d), d);
  });
});
