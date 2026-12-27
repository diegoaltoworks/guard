import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { openFeatureStrategies } from '../src/adapters/flags.js';
import { memoryStorage } from '../src/adapters/memory.js';
import { localIssuer } from '../src/adapters/local-issuer.js';
import { createGuard } from '../src/index.js';
import { next, visitors } from './visitors.js';
import type {
  From,
  Intent,
  GuardEvent,
  LiveStrategy,
  StrategiesPort,
  StrategySource,
} from '../src/index.js';

const secret = 'test-secret-test-secret-test-secret';
const intent = {
  resource: 'order',
  subject: 'A',
  action: 'pay' as const,
  metadata: { amount: 10 },
  signals: { ip: '1' },
};
const later = <T>(value: T) =>
  new Promise<T>((r) => {
    setTimeout(r, 5, value);
  });
const big = ({ intent }: { readonly intent: Readonly<Intent> }) =>
  Number(intent.metadata?.['amount']) > 100;

function setup(strategies: StrategySource | StrategiesPort<'pay'>) {
  const sent: string[] = [];
  const texts: string[] = [];
  const events: GuardEvent[] = [];
  const shared = {
    storage: memoryStorage(),
    secret,
    onEvent: ({ event }: { event: GuardEvent }) => void events.push(event),
    challenges: {
      email: localIssuer({ secret, send: async (m) => sent.push(m.code) > 0 }),
      sms: localIssuer({ secret, send: async (m) => texts.push(m.code) > 0 }),
    },
  };
  const port = typeof strategies === 'object' && 'get' in strategies;
  const guard = port
    ? visitors(createGuard({ ...shared, strategies: strategies }))
    : visitors(
        createGuard({ ...shared, strategies: { pay: strategies as StrategySource<'pay'> } }),
      );
  return { guard, sent, texts, events, last: () => events.filter((e) => !e.step).at(-1)! };
}
const limits = [{ per: 'ip', max: 50, window: '1h' }] as const;
const base: LiveStrategy = { level: 'sensitive', limits, challenge: { by: 'email' } };

describe('strategies worked out on the fly', () => {
  it('resolves one field from a function', async () => {
    const { guard, sent } = setup({ ...base, level: (c) => (big(c) ? 'sensitive' : 'open') });
    assert.equal((await guard.request(intent)).allowed, true);
    const costly = { ...intent, metadata: { amount: 500 } };
    assert.equal(next(await guard.request(costly)), 'challenge');
    assert.equal(next(await guard.redeem(costly)), 'stop');
    assert.equal((await guard.respond({ ...costly, answer: sent[0]! })).allowed, true);
    assert.equal((await guard.redeem(costly)).allowed, true);
    assert.equal(next(await guard.redeem(costly)), 'stop');
  });

  it('resolves every depth: promises, async functions, whole limits and named ports', async () => {
    const { guard, sent, texts } = setup({
      mode: Promise.resolve('enforce' as const),
      level: async () => later('sensitive' as const),
      limits: async () =>
        later([
          { per: 'ip', max: async (c) => later(big(c) ? 1 : 2), window: () => '1h' as const },
        ]),
      escalation: { ip: { steps: () => ['wait 1m' as const] } },
      challenge: (c) => ({
        by: big(c) ? 'sms' : 'email',
        maxTries: () => later(1),
        validFor: Promise.resolve('1m' as const),
      }),
    });
    await guard.request(intent);
    assert.deepEqual([sent.length, texts.length], [1, 0]);
    assert.equal(next(await guard.request({ ...intent, metadata: { amount: 500 } })), 'wait'); // one allowed, already used
    assert.equal(next(await guard.request(intent)), 'challenge'); // two allowed
    assert.equal(next(await guard.respond({ ...intent, answer: 'x' })), 'stop'); // one try
  });

  it('resolves a whole strategy, with one lookup for each call', async () => {
    let lookups = 0;
    const { guard } = setup(async (c) => {
      lookups++;
      return later({ ...base, level: big(c) ? ('sensitive' as const) : ('open' as const) });
    });
    assert.equal((await guard.request(intent)).allowed, true);
    assert.equal(lookups, 1);
    await guard.redeem(intent);
    assert.equal(lookups, 2);
  });

  it('gives the function the whole case', async () => {
    let seen: From | undefined;
    await setup((from) => {
      seen = from;
      return base;
    }).guard.request(intent);
    const { signals, ...what } = intent;
    assert.deepEqual(seen, { intent: what, signals });
  });

  it('works out fields side by side', async () => {
    const slow =
      <T>(v: T) =>
      () =>
        new Promise<T>((r) => {
          setTimeout(r, 60, v);
        });
    const { guard } = setup({
      level: slow('open' as const),
      limits: slow(limits),
      challenge: slow({ by: 'email' }),
    });
    const started = performance.now();
    await guard.request(intent);
    assert.ok(performance.now() - started < 150);
  });

  it('leaves a port alone, even though it has functions in it', async () => {
    const codes: string[] = [];
    const by = localIssuer({ secret, send: async (m) => codes.push(m.code) > 0 });
    const { guard } = setup({
      level: () => 'sensitive' as const,
      limits,
      challenge: { by: () => by },
    });
    await guard.request(intent);
    assert.equal((await guard.respond({ ...intent, answer: codes[0]! })).allowed, true);
  });

  for (const [name, source] of Object.entries<() => StrategySource>({
    throws: () => ({
      ...base,
      limits: () => {
        throw new Error('lookup');
      },
    }),
    rejects: () => ({
      ...base,
      level: async () => {
        throw new Error('lookup');
      },
    }),
    'answers with nonsense': () => ({ ...base, level: (() => 'anything') as never }),
    'answers with nothing': () => (() => undefined) as never,
    'is a rejected promise': () => Promise.reject(new Error('lookup')),
  })) {
    it(`refuses when a function ${name}`, async () => {
      const { guard, last } = setup(source());
      assert.deepEqual(await guard.request(intent), { allowed: false });
      assert.equal(last().detail, 'strategy_error');
      assert.equal(next(await guard.redeem(intent)), 'stop');
      await guard.reportFailure(intent);
    });
  }

  it('can be closed or switched off while its other lookups fail', async () => {
    let mode: 'closed' | 'off' = 'closed';
    const { guard, last } = setup({
      ...base,
      mode: () => mode,
      limits: () => {
        throw new Error('lookup');
      },
    });
    await guard.request(intent);
    assert.equal(last().detail, 'mode_closed');
    mode = 'off';
    assert.equal((await guard.request(intent)).allowed, true);
  });

  it('still checks plain strategies at startup', () => {
    assert.throws(() => setup({ ...base, limits: [] as never }), /at least one limit/);
  });

  it("never applies one case's flags to another when the flags fail", async () => {
    let up = true;
    const client = {
      getObjectValue: async (_: string, __: object, target?: object) => {
        if (!up) throw new Error('flags');
        return (target as { targetingKey?: string }).targetingKey === 'tester'
          ? { mode: 'off' }
          : {};
      },
    };
    const { guard } = setup(openFeatureStrategies<'pay'>({ defaults: { pay: base }, client }));
    assert.equal(
      (await guard.request({ ...intent, signals: { ip: '1', device: 'tester' } })).allowed,
      true,
    );
    up = false;
    assert.equal(next(await guard.request(intent)), 'challenge');
  });

  it('keeps the last good answer of a port that is the same for everyone, and works it out afresh', async () => {
    let up = true;
    const { guard } = setup({
      get: () => {
        if (!up) throw new Error('flags');
        return { ...base, level: (c) => (big(c) ? 'sensitive' : 'open') };
      },
    });
    await guard.request(intent);
    up = false;
    assert.equal((await guard.request(intent)).allowed, true);
    assert.equal(next(await guard.request({ ...intent, metadata: { amount: 500 } })), 'challenge');
  });
});
