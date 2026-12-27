/** One replica of an app: its own process, its own guard and its own connection. Driven by messages from fleet.ts. */
import { createGuard } from '../src/index.js';
import type { Grant, Intent, Result, Signals, StoragePort } from '../src/index.js';
import { openStore } from './databases.js';
import type { Target } from './databases.js';

export interface Call {
  readonly do: 'request' | 'respond' | 'redeem' | 'ban' | 'memory';
  readonly action?: string;
  readonly subject?: string;
  readonly metadata?: Readonly<Record<string, string>>;
  readonly signals?: Signals;
  readonly challenge?: { readonly id: string; readonly answer?: string } | undefined;
  readonly grant?: Grant | undefined;
}
export interface Outcome {
  readonly result: Result;
  readonly ms: number;
}
export interface Report {
  /** In the order of the calls. */
  readonly outcomes: readonly Outcome[];
  readonly sent: number;
  /** Answers that reached the challenge port. */
  readonly checked: number;
  /** Storage, strategy or challenge errors, as the guard's events saw them. */
  readonly errors: number;
  /** What the store said went wrong since the replica started, and how often. */
  readonly said: Readonly<Record<string, number>>;
  readonly heapBytes: number;
}
export interface Settings {
  readonly target: Target;
  readonly timeoutMs: number;
}

/** The answer to every challenge. What is under test is who gets to give it, and how often. */
export const RIGHT = 'right';
const HUGE = 1_000_000;

if (process.send) {
  const { target, timeoutMs } = JSON.parse(process.argv[2] ?? '') as Settings;
  const { storage: store, ready } = await openStore({ target, timeoutMs });
  const said: Record<string, number> = {};
  const storage = new Proxy(store, {
    get: (all, name: keyof StoragePort) => async (args: never) => {
      try {
        return await all[name](args);
      } catch (error) {
        const text = `${name}: ${String(error)}`.slice(0, 200);
        said[text] = (said[text] ?? 0) + 1;
        throw error;
      }
    },
  });

  const count = { sent: 0, checked: 0, errors: 0 };
  const challenge = {
    by: {
      issue: async () => {
        count.sent++;
        return true;
      },
      verify: async ({ answer }: { answer: string }) => {
        count.checked++;
        return answer === RIGHT;
      },
    },
  };
  const guard = createGuard({
    storage,
    secret: 'only-for-stress-tests-never-for-real',
    onEvent: ({ event }) => {
      if (event.outcome === 'error' && 'step' in event) count.errors++;
    },
    strategies: {
      read: { level: 'open', limits: [{ per: 'ip', max: 50, window: '1h' }] },
      everyone: { level: 'open', limits: [{ per: 'action', max: 200, window: '1h' }] },
      browse: {
        level: 'open',
        limits: [{ per: 'device', count: 'distinct', max: 5, window: '1h' }],
      },
      visit: {
        level: 'open',
        grants: 'always',
        limits: [{ per: 'ip', max: HUGE, window: '1m' }],
      },
      capped: {
        level: 'open',
        limits: [
          { per: 'ip', max: 1, window: '1h', onHit: 'escalate' },
          { per: 'action', max: 20, window: '1h' },
        ],
        escalation: { ip: { steps: ['challenge'], burst: 0, persist: 0 } },
        challenge: { ...challenge, issues: { max: HUGE, window: '1h' } },
      },
      climb: {
        level: 'open',
        limits: [{ per: 'ip', max: 10, window: '1h', onHit: 'escalate' }],
        escalation: { ip: { steps: ['block 1h', 'ban'] } },
      },
      lenient: {
        level: 'open',
        limits: [{ per: 'ip', max: HUGE, window: '1m' }],
        onStorageError: 'allowed',
      },
      change: { level: 'sensitive', limits: [{ per: 'ip', max: HUGE, window: '1m' }], challenge },
    },
  });

  const run = async (call: Call): Promise<Result> => {
    const { action = 'read', subject = 'one', metadata = {}, signals = {}, challenge: sent } = call;
    const args = {
      intent: { resource: 'account', subject, action, metadata } as Intent<'read'>,
      signals,
    };
    switch (call.do) {
      case 'request':
        return guard.request({ ...args, challenge: sent });
      case 'respond':
        return guard.respond({
          ...args,
          challenge: { id: sent?.id ?? '', answer: sent?.answer ?? '' },
        });
      case 'redeem':
        return guard.redeem({ ...args, grant: call.grant });
      case 'ban':
        await guard.ban({ signal: 'ip', value: signals.ip ?? '' });
        return { allowed: true };
      case 'memory':
        global.gc?.();
        return { allowed: true };
    }
  };

  process.on('message', ({ id, calls }: { id: number; calls: readonly Call[] }) => {
    const before = { ...count };
    void Promise.all(
      calls.map(async (call): Promise<Outcome> => {
        const started = performance.now();
        const result = await run(call);
        return { result, ms: performance.now() - started };
      }),
    ).then((outcomes) => {
      const report: Report = {
        outcomes,
        sent: count.sent - before.sent,
        checked: count.checked - before.checked,
        errors: count.errors - before.errors,
        said: { ...said },
        heapBytes: process.memoryUsage().heapUsed,
      };
      process.send?.({ id, report });
    });
  });
  process.on('disconnect', () => process.exit());
  void ready()
    .catch(() => undefined)
    .then(() => process.send?.({ ready: true }));
}
