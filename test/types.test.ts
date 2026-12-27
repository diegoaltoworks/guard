/** What must not compile. The type checker runs these: an unused `@ts-expect-error` fails the build. */
import { describe, it } from 'node:test';
import { createGuard, METRICS } from '../src/index.js';
import type {
  AdminEvent,
  Intent,
  GuardEvent,
  GuardOptions,
  Limit,
  Limits,
  LiveStrategy,
  MetricsPort,
  Plain,
  Result,
  StoragePort,
  Strategy,
} from '../src/index.js';

type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const sure = <_A extends true, _B extends true = true>() => undefined;

const limits: Limits = [{ per: 'ip', max: 1, window: '1m' }];
const challenge = { by: 'code' } as const;
declare const storage: StoragePort;
declare const result: Result;
declare const event: GuardEvent;
declare const metrics: MetricsPort;
const never = (..._: readonly unknown[]) => undefined;

export function results() {
  if (result.allowed) {
    sure<Same<typeof result.challenge, undefined>>();
    sure<Same<typeof result.retryAfter, undefined>>();
  }
  if (result.challenge) {
    sure<Same<typeof result.challenge.id, string>>();
    sure<Same<typeof result.allowed, false>>();
  }
  if (result.retryAfter !== undefined) {
    sure<Same<typeof result.retryAfter, number>>();
    sure<Same<typeof result.challenge, undefined>>();
  }
  // @ts-expect-error only a wait has a time
  const seconds: number = result.retryAfter;
  // @ts-expect-error it is a challenge or a wait, never both
  const wait: Result = { allowed: false, challenge: { id: 'x' }, retryAfter: 1 };
  // @ts-expect-error a result says whether it is allowed, and has no status
  if (result.status) never();
  never(seconds, wait);
}

export function strategies() {
  const good: Strategy[] = [
    { level: 'open', limits },
    { level: 'open', limits, onStorageError: 'allowed' },
    { level: 'sensitive', limits, challenge },
    {
      level: 'open',
      limits: [
        {
          per: 'subject',
          count: 'failures',
          max: 1,
          window: '1m',
          onHit: 'protect',
          protectFor: '1h',
        },
      ],
      challenge,
    },
  ];
  // @ts-expect-error sensitive needs a challenge
  const a: Strategy = { level: 'sensitive', limits };
  // @ts-expect-error sensitive always refuses when storage is down
  const b: Strategy = { level: 'sensitive', limits, challenge, onStorageError: 'allowed' };
  // @ts-expect-error at least one limit
  const c: Strategy = { level: 'open', limits: [] };
  // @ts-expect-error a failure limit must escalate or protect
  const d: Limit = { per: 'ip', count: 'failures', max: 1, window: '1m' };
  // @ts-expect-error a failure limit must escalate or protect
  const e: Limit = { per: 'ip', count: 'failures', max: 1, window: '1m', onHit: 'wait' };
  // @ts-expect-error distinct subjects per subject is always one
  const f: Limit = { per: 'subject', count: 'distinct', max: 1, window: '1m' };
  // @ts-expect-error nothing is protected
  const g: Limit = { per: 'ip', max: 1, window: '1m', protectFor: '1h' };
  // @ts-expect-error not a duration
  const h: Limit = { per: 'ip', max: 1, window: '1 minute' };
  // @ts-expect-error not a step
  const i: Strategy = { level: 'open', limits, escalation: { ip: { steps: ['jail 1h'] } } };
  // @ts-expect-error at least one step
  const j: Strategy = { level: 'open', limits, escalation: { ip: { steps: [] } } };
  // @ts-expect-error a misspelt field
  const k: Strategy = { level: 'open', limits, onStorageErr: 'denied' };
  // @ts-expect-error an outside limiter has its own max
  const l: Limit = { per: 'ip', limiter: 'x', max: 1 };
  never(good, a, b, c, d, e, f, g, h, i, j, k, l);
}

export function live() {
  const good: LiveStrategy[] = [
    { level: ({ intent }) => (intent.subject === 'A' ? 'open' : 'sensitive'), limits, challenge },
    { level: 'open', limits: async () => limits },
    {
      level: 'open',
      limits: [{ per: 'ip', max: async () => 1, window: Promise.resolve('1m' as const) }],
    },
  ];
  // @ts-expect-error it may turn out sensitive, so it needs a challenge
  const a: LiveStrategy = {
    level: ({ intent }) => (intent.subject === 'A' ? 'open' : 'sensitive'),
    limits,
  };
  // @ts-expect-error a plain mistake is still a mistake
  const b: LiveStrategy = { level: 'sensitive', limits, challenge, onStorageError: 'allowed' };
  const c: LiveStrategy = {
    level: 'open',
    // @ts-expect-error max must be a number
    limits: [{ per: 'ip', max: () => 'five', window: '1m' }],
  };
  const d: LiveStrategy = {
    level: 'open',
    limits: [
      // @ts-expect-error metadata is unknown JSON until you declare the action
      { per: 'ip', max: ({ intent }) => (intent.metadata?.['amount'] > 5 ? 1 : 2), window: '1m' },
    ],
  };
  never(good, a, b, c, d);
}

export function intents() {
  const good: Intent = {
    resource: 'order',
    subject: 'A',
    action: 'x',
    metadata: { a: [1, { b: null }] },
  };
  // @ts-expect-error a Date is not plain JSON
  const a: Intent = { ...good, metadata: { at: new Date() } };
  // @ts-expect-error nor is undefined, which would vanish
  const b: Intent = { ...good, metadata: { to: undefined } };
  const { subject: _, ...rest } = good;
  // @ts-expect-error a subject is required
  const c: Intent = rest;
  sure<Same<Plain<{ a: number; at: Date }>, { readonly a: number; readonly at: never }>>();
  never(a, b, c);
}

export function guards() {
  const options = { storage, secret: 'x' } satisfies Partial<GuardOptions>;
  const guard = createGuard({ ...options, strategies: { change: { level: 'open', limits } } });
  const intent = { resource: 'order', subject: 'A' };
  void guard.request({ intent: { ...intent, action: 'change' } });
  // @ts-expect-error there is no strategy for it
  void guard.request({ intent: { ...intent, action: 'chnage' } });
  // @ts-expect-error respond needs an answer
  void guard.respond({ intent: { ...intent, action: 'change' }, challenge: { id: 'x' } });
  // @ts-expect-error respond needs the id
  void guard.respond({ intent: { ...intent, action: 'change' }, challenge: { answer: 'x' } });
  void guard
    .run({ intent: { ...intent, action: 'change' }, act: async () => ({ id: 7 }) })
    .then((done) => {
      if (!done.allowed) sure<Same<typeof done.result, undefined>>();
      else sure<Same<typeof done.result, { id: number }>>();
    });
  // @ts-expect-error run needs an act
  void guard.run({ intent: { ...intent, action: 'change' } });
  // @ts-expect-error an intent is passed by name, not spread
  void guard.request({ ...intent, action: 'change' });
  void guard.request({ intent: { ...intent, action: 'change' }, signals: { ip: undefined } });
  // @ts-expect-error who is asking is not part of what they intend
  void guard.request({ intent: { ...intent, action: 'change', signals: { ip: '1' } } });
  // @ts-expect-error an id is not part of what somebody intends
  void guard.request({ intent: { ...intent, action: 'change', challenge: { id: 'x' } } });
  // @ts-expect-error the guard finds nobody's address: your provider does
  void guard.request({ intent: { ...intent, action: 'change', contact: 'a@example.com' } });
  // @ts-expect-error not a signal
  void guard.ban({ signal: 'devise', value: 'x' });
  // @ts-expect-error a block has to end
  void guard.block({ signal: 'ip', value: 'x' });
}

export function events() {
  if (event.action === 'admin' && event.call === 'ban') sure<Same<typeof event, AdminEvent>>();
  if (event.step) sure<Same<typeof event.status, undefined>>();
  // @ts-expect-error not a cause
  if (event.detail === 'banned') never();
  metrics.count({ metric: METRICS.decisions, labels: { action: 'x' } });
  // @ts-expect-error a histogram is observed, not counted
  metrics.count({ metric: METRICS.duration, labels: {} });
  // @ts-expect-error not a label
  metrics.count({ metric: METRICS.decisions, labels: { subject: 'x' } });
}

describe('types', () => {
  it('compiled, so everything above that should be refused was', () => undefined);
});
