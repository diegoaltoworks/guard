import { createHmac, randomUUID } from 'node:crypto';
import { canonical } from './canonical.js';
import {
  allowance, checkStrategy, isBuiltIn, isExternal, limiterOf, parseStep, windowName,
} from './strategy.js';
import type { Ports } from './strategy.js';
import { entriesOf, isRecord } from './typed.js';
import { toMs } from './duration.js';
import type { BansPort } from '../ports/bans.js';
import type { ChallengePort } from '../ports/challenge.js';
import type { AdminCall, GuardedCall, Detail, EventsPort, GuardEvent, Outcome, Step } from '../ports/events.js';
import type { LimiterPort } from '../ports/limiter.js';
import type { JudgeInput, Judgement, LadderStep, StoragePort } from '../ports/storage.js';
import type {
  ActionName, Asker, ChallengeName, Intent, Duration, ExternalLimit, From, LimiterName, Mode, Per, RequestArgs, Result, Status, Stop,
  Strategy, Wait, Allowed,
} from './types.js';


export interface GuardOptions<A extends ActionName = ActionName> {
  readonly storage: StoragePort;
  /** At least 32 characters. Used to hash identifiers before storage. */
  readonly secret: string;
  /** Challenge ports that a strategy can name in `by`, so strategies can be plain JSON. */
  readonly challenges?: { readonly [N in ChallengeName]: ChallengePort };
  /** Limiter ports that a limit can name in `limiter`. */
  readonly limiters?: { readonly [N in LimiterName]: LimiterPort };
  /** Receives every event. */
  readonly onEvent?: EventsPort | readonly EventsPort[];
  /** Extra durable ban check, e.g. your database. */
  readonly isBanned?: BansPort;
  readonly prefix?: string;
  /** The rules for each action, by its name. */
  readonly strategies: { readonly [K in A]: Strategy };
}

export interface Guard<A extends ActionName = ActionName> {
  request(args: RequestArgs<A>): Promise<Result>;
  /**
   * Tell the guard about a failure only you can see: it allowed the request, then your own
   * check failed, e.g. a wrong password. Never throws on storage errors.
   */
  reportFailure(args: Asker & { readonly intent: Intent<A> }): Promise<void>;
  /**
   * `signal` is a name from `signals`, or "subject" (as "account:user-42"),
   * or "action". No duration means until `unban`.
   */
  ban(who: { readonly signal: Per; readonly value: string; readonly duration?: Duration | undefined }): Promise<void>;
  unban(who: { readonly signal: Per; readonly value: string }): Promise<void>;
  block(who: { readonly signal: Per; readonly value: string; readonly duration: Duration }): Promise<void>;
  unblock(who: { readonly signal: Per; readonly value: string }): Promise<void>;
}

const allowed: Allowed = { allowed: true };
const denied: Stop = { allowed: false };
const wait = (ms: number): Wait => ({
  allowed: false, retryAfter: Math.max(1, Math.ceil(ms / 1000)),
});

/** What a gate found. With a `result`, the call ends there. */
interface Finding {
  outcome: Outcome;
  detail?: Detail;
  signal?: Per | undefined;
  error?: unknown;
  result?: Result;
}
type Verdict = Finding & { result: Result };
type Gate = (step: Step, signal: Per | undefined, check: () => Promise<Finding>) => Promise<Finding>;

/** The part of a finding that goes in an event. What the caller is told stays out. */
const seen = ({ outcome, detail, signal, error }: Finding) =>
  ({ outcome, ...(detail && { detail }), ...(signal && { signal }), ...(error === undefined ? {} : { error }) });

const severity: Partial<Record<Outcome, number>> = { limited: 1, blocked: 2, banned: 3 };

/** The most serious refusal, and the longest wait among equals. */
function worst(findings: Finding[]): Verdict | undefined {
  const rank = (f: Finding) => (severity[f.outcome] ?? 0) * 1e9 + (f.result?.retryAfter ?? 0);
  return findings
    .filter((f): f is Verdict => f.result !== undefined && severity[f.outcome] !== undefined)
    .sort((a, b) => rank(b) - rank(a))[0];
}

function toFinding(j: Judgement): Finding {
  const detail = (kind: LadderStep['kind']): Detail =>
    j.burst ? 'burst' : `${kind}_${j.started ? 'started' : 'active'}`;
  switch (j.state) {
    case 'ban': return { outcome: 'banned', detail: detail('ban'), result: denied };
    case 'block': return { outcome: 'blocked', detail: detail('block'), result: wait(j.retryMs) };
    case 'wait': return { outcome: 'limited', detail: detail('wait'), result: wait(j.retryMs) };
    case 'limited': return { outcome: 'limited', detail: 'window_full', result: wait(j.retryMs) };
    case 'challenge': return { outcome: 'challenged', detail: detail('challenge') };
    case 'protect': return { outcome: 'done', detail: 'protect_started' };
    case 'ok': return j.protected ? { outcome: 'passed', detail: 'protected' } : { outcome: 'passed' };
  }
}

/** Like Promise.all, but lets everything finish first so no event arrives late. */
async function settle<const T extends readonly unknown[]>(work: T): Promise<{ -readonly [K in keyof T]: Awaited<T[K]> }> {
  await Promise.allSettled(work);
  return Promise.all(work);
}

export function createGuard<A extends ActionName>(options: GuardOptions<A>): Guard<A>;
export function createGuard(options: GuardOptions): Guard {
  const { storage, secret, isBanned, strategies, prefix = 'guard' } = options;
  if (secret.length < 32) throw new Error('secret must be at least 32 characters');
  const ports: Ports = { challenges: options.challenges ?? {}, limiters: options.limiters ?? {} };
  const plain = new Map<string, Strategy>();
  const sources = Object.entries<unknown>(strategies);
  // Twice: the second time, each is also checked against the others.
  for (let round = 0; round < 2; round++) {
    for (const [name, strategy] of sources) {
      checkStrategy(name, strategy, ports, () => plain.values());
      plain.set(name, strategy);
    }
  }

  const hash = (...parts: string[]) =>
    createHmac('sha256', secret).update(JSON.stringify(parts)).digest('base64url');

  // Identifiers are hashed, so no IPs, emails or references sit in the storage.
  // The {braces} mark which keys belong together, for stores that shard.
  const signalKey = (signal: Per, value: string, suffix: string, root = prefix) =>
    `${root}:{${hash('signal', signal, value)}}:${suffix}`;
  /** Observing keeps its own state, so it can never affect a strategy that enforces. */
  const rootOf = (strategy: Strategy) => (strategy.mode === 'observe' ? `${prefix}:observe` : prefix);

  function judgeInput(
    mode: JudgeInput['mode'], c: Asked, strategy: Strategy, signal: Per, value: string,
  ): JudgeInput {
    const at = (suffix: string) => signalKey(signal, value, suffix, rootOf(strategy));
    const observing = strategy.mode === 'observe';
    const escalation = strategy.escalation?.[signal];
    const burst = allowance(escalation?.burst, 20, '1m');
    const persist = allowance(escalation?.persist, 50, '1h');
    const scope = escalation?.shared ? 'shared' : `action:${c.intent.action}`;
    const windows = mode !== 'request' && mode !== 'failure' ? [] : strategy.limits
      .filter(isBuiltIn)
      .filter((l) => l.per === signal && (l.count === 'failures') === (mode === 'failure'))
      .map((l) => ({
        key: at(windowName(c.intent.action, l.count, l.window)),
        member: l.count === 'distinct' ? hash('subject', subjectOf(c)) : randomUUID(),
        windowMs: toMs(l.window),
        max: l.max,
        onHit: l.onHit ?? 'wait',
        protectMs: toMs(l.protectFor ?? l.window),
      }));
    return {
      mode,
      keys: {
        ban: at('ban'), block: at('block'), protect: at('protect'), strikes: at(`${scope}:strikes`),
        wait: at(`${scope}:wait`), challenge: at(`${scope}:challenge`), ignored: at(`${scope}:ignored`),
        persisted: at(`${scope}:persisted`),
      },
      windows,
      ladder: (escalation?.steps ?? []).map(parseStep),
      // When observing, callers are never told to wait, so they can't be ignoring it.
      burst: observing ? 0 : burst.max,
      burstMs: toMs(burst.window),
      persist: observing ? 0 : persist.max,
      persistMs: toMs(persist.window),
      memoryMs: toMs(escalation?.forgetAfter ?? '24h'),
    };
  }

  const sinks = [options.onEvent ?? []].flat();
  function emit(event: GuardEvent) {
    for (const sink of sinks) {
      // Observability must never change a decision.
      try {
        Promise.resolve(sink({ event: { ...event } })).catch(() => {});
      } catch { /* ignored */ }
    }
  }

  function checkIntent(c: Intent) {
    // Plain JavaScript can pass anything. A field in the wrong place must not be silently ignored.
    if (!isRecord(c)) throw new Error('pass the intent by name: { intent }');
    const extra = Object.keys(c).find((k) => !INTENT_FIELDS.includes(k));
    if (extra !== undefined) throw new Error(`"${extra}" is not part of an intent`);
    if (!c.subject || !c.action || typeof c.action !== 'string') {
      throw new Error('intent needs a subject and an action');
    }
    if (!said(c.resource) || !/^[\w-]+$/.test(c.resource)) {
      throw new Error('intent.resource must name a kind of thing, such as "account"');
    }
    if (c.metadata !== undefined && (typeof c.metadata !== 'object' || Array.isArray(c.metadata))) {
      throw new Error('intent.metadata must be an object');
    }
    canonical(c.metadata ?? {}); // throws on anything that can't be hashed faithfully
  }

  /** Finds the strategy, applies its mode, then runs the gates. */
  async function handle(
    call: GuardedCall, c: Asked, onError: (strategy: Strategy) => Result,
    body: (strategy: Strategy, gate: Gate) => Promise<Verdict>,
  ): Promise<Result> {
    checkIntent(c.intent);
    for (const name of RESERVED) {
      if (Object.hasOwn(c.signals, name)) throw new Error(`"${name}" can't be the name of a signal`);
    }
    const strategy = plain.get(c.intent.action);
    if (!strategy) throw new Error(`No strategy for action "${c.intent.action}"`);
    const { mode = 'enforce' } = strategy;
    const whenDown = mode === 'observe' ? allowed : onError(strategy);
    return run(call, c, mode, whenDown, async (gate) => {
      if (mode === 'off') return { outcome: 'allowed', detail: 'mode_off', result: allowed };
      if (mode === 'closed' && call !== 'report_failure') return { outcome: 'blocked', detail: 'mode_closed', result: denied };
      const missing = missingFrom(c, strategy);
      for (const signal of missing) {
        await gate('signal', signal, () => Promise.resolve({ outcome: 'failed', detail: 'signal_missing' }));
      }
      // A failure is still counted against whatever is there.
      const verdict: Verdict = missing[0] !== undefined && call !== 'report_failure'
        ? { outcome: 'failed', detail: 'signal_missing', signal: missing[0], result: denied }
        : await body(strategy, gate);
      // Report what would have happened, and let the caller through.
      return mode === 'observe' ? { ...verdict, result: allowed } : verdict;
    });
  }

  const labelsOf = (c: Asked, call: GuardedCall, mode: Mode) =>
    ({ action: c.intent.action, resource: c.intent.resource, call, mode, correlationId: c.correlationId });

  /** Runs one guard call: an event per gate, then exactly one final event. */
  async function run(
    call: GuardedCall, c: Asked, mode: Mode, onError: Result, body: (gate: Gate) => Promise<Verdict>,
  ): Promise<Result> {
    const labels = labelsOf(c, call, mode);
    const gate: Gate = async (step, signal, check) => {
      const started = performance.now();
      const by = signal === undefined ? {} : { signal };
      try {
        const finding = await check();
        emit({ ...labels, step, ...by, ...seen(finding), durationMs: performance.now() - started });
        return { ...by, ...finding };
      } catch (error) {
        const detail = 'storage_error';
        emit({ ...labels, step, ...by, outcome: 'error', detail, error, durationMs: performance.now() - started });
        throw error;
      }
    };

    const started = performance.now();
    let verdict: Verdict;
    try {
      verdict = await body(gate);
    } catch (error) {
      verdict = { outcome: 'error', detail: 'storage_error', error, result: onError };
    }
    const { result } = verdict;
    const status: Status = result.allowed ? 'allowed' : 'denied';
    emit({ ...labels, ...seen(verdict), ...(call === 'report_failure' ? {} : { status }), durationMs: performance.now() - started });
    return { ...result };
  }

  /** Bans, blocks, penalties and counting for one subject, in one storage call. */
  async function judgeSignal(
    mode: JudgeInput['mode'], c: Asked, strategy: Strategy, signal: Per, value: string,
  ): Promise<Finding> {
    const [judged, banned] = await Promise.all([
      storage.judge(judgeInput(mode, c, strategy, signal, value)),
      mode === 'check' || mode === 'peek' || mode === 'request' ? isBanned?.({ signal, value }) ?? false : false,
    ]);
    if (banned) return { outcome: 'banned', detail: 'ban_active', result: denied };
    return toFinding(judged);
  }

  async function checkLimiter(c: Asked, strategy: Strategy, limit: ExternalLimit): Promise<Finding> {
    const [, value] = signalsOf(c).find(([name]) => name === limit.per) ?? [];
    if (value === undefined) throw new Error(`There is no "${limit.per}"`); // `handle` has refused already
    const { ok, retryMs } = await limiterOf(limit, ports).count({
      key: signalKey(limit.per, value, c.intent.action, rootOf(strategy)),
    });
    if (ok) return { outcome: 'passed' };
    if (limit.onHit === 'escalate') return judgeSignal('strike', c, strategy, limit.per, value);
    return { outcome: 'limited', detail: 'external_limit', result: wait(retryMs) };
  }

  /**
   * Checks the caller first, and what everyone shares last, stopping at the first refusal. So a
   * caller who is refused never uses up a limit that others need. Signals with nothing to count
   * go first too, so a strategy with no shared limits costs one round trip.
   */
  async function judgeAll(c: Asked, strategy: Strategy, gate: Gate): Promise<Finding[]> {
    const counted = new Set<Per>([
      ...strategy.limits.filter((l) => l.count !== 'failures').map((l) => l.per),
      ...entriesOf(strategy.escalation ?? {}).flatMap(([signal, ladder]) => (ladder ? [signal] : [])),
    ]);
    const present = signalsOf(c).map(([signal, value]) => ({ signal, value, turn: counted.has(signal) ? turnOf(signal) : 0 }));
    const limiters = strategy.limits.filter(isExternal);
    const findings: Finding[] = [];
    for (const turn of [...new Set(present.map((p) => p.turn))].sort((a, b) => a - b)) {
      findings.push(...await settle([
        ...present.filter((p) => p.turn === turn).map(({ signal, value }) =>
          gate('signal', signal, () => judgeSignal('request', c, strategy, signal, value))),
        ...limiters.filter((l) => turnOf(l.per) === turn).map((limit) =>
          gate('limiter', limit.per, () => checkLimiter(c, strategy, limit))),
      ]));
      if (worst(findings)) break;
    }
    return findings;
  }

  /** Adds one to every failure limit whose signal is present. */
  const countFailure = (c: Asked, strategy: Strategy, gate: Gate): Promise<Finding[]> =>
    settle(signalsOf(c)
      .filter(([signal]) => strategy.limits.some((l) =>
        isBuiltIn(l) && l.count === 'failures' && l.per === signal))
      .map(([signal, value]) =>
        gate('failure', signal, () => judgeSignal('failure', c, strategy, signal, value))));

  /** Bans and blocks set by hand or by your own code. */
  async function admin(call: AdminCall, signal: Per, change: () => Promise<void>) {
    const started = performance.now();
    const event = { action: 'admin', mode: 'enforce', call, signal } as const;
    try {
      await change();
    } catch (error) {
      emit({ ...event, outcome: 'error', detail: 'storage_error', error, durationMs: performance.now() - started });
      throw error;
    }
    emit({ ...event, outcome: 'done', durationMs: performance.now() - started });
  }

  const guard: Guard = {
    async request(args) {
      const c = asked(args);
      return handle('request', c, (s) => (s.onStorageError === 'allowed' ? allowed : denied), async (strategy, gate) => {
        const findings = await judgeAll(c, strategy, gate);
        const stop = worst(findings);
        if (stop) return stop;

        const escalated = findings.find((f) => f.outcome === 'challenged');
        const guarded = findings.find((f) => f.detail === 'protected');
        // Nothing here can confirm the caller, so refuse.
        if (escalated || guarded || strategy.level === 'sensitive') {
          const cause = (escalated ?? guarded)?.signal;
          return { ...(cause ? { signal: cause } : {}), outcome: 'challenged', result: denied };
        }
        return { outcome: 'allowed', result: allowed };
      });
    },

    async reportFailure(args) {
      const c = asked(args);
      await handle('report_failure', c, () => denied, async (strategy, gate) => {
        const findings = await countFailure(c, strategy, gate);
        const cause = worst(findings) ?? findings.find((f) => f.detail === 'protect_started');
        return { outcome: 'done', detail: 'failure_recorded', ...cause, result: denied };
      });
    },

    ban: ({ signal, value, duration }) => {
      const ttl = duration === undefined ? undefined : toMs(duration);
      return admin('ban', signal, () => storage.put({ key: signalKey(signal, value, 'ban'), ttlMs: ttl }));
    },
    unban: ({ signal, value }) =>
      admin('unban', signal, () => storage.remove({ keys: [signalKey(signal, value, 'ban')] })),
    block: ({ signal, value, duration }) => {
      const ttl = toMs(duration);
      return admin('block', signal, () => storage.put({ key: signalKey(signal, value, 'block'), ttlMs: ttl }));
    },
    unblock: ({ signal, value }) =>
      admin('unblock', signal, () => storage.remove({ keys: [signalKey(signal, value, 'block')] })),
  };
  return guard;
}

/** One call, as the guard sees it: what is wanted, and who wants it. */
interface Asked extends From { readonly correlationId: string | undefined }

function asked({ intent, signals = {}, correlationId }: Asker & { readonly intent: Intent }): Asked {
  // Plain JavaScript can pass anything, and `null` is not caught by a default.
  if (!isRecord(signals)) throw new Error('signals must be an object');
  return { intent, signals, correlationId };
}

const INTENT_FIELDS: readonly string[] = ['resource', 'subject', 'action', 'metadata'];

/** The guard works these out itself, so nobody can supply them. */
const RESERVED = ['subject', 'action', 'ipAgent'] as const;

/** Order 123 and payment 123 are different subjects. */
const subjectOf = (c: Asked) => `${c.intent.resource}:${c.intent.subject}`;

const said = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/** Every signal this call has, by name. Empty ones, and anything that isn't text, count as missing. */
function signalsOf(c: Asked): readonly (readonly [Per, string])[] {
  const { ip, userAgent } = c.signals;
  const ipAgent = said(ip) && said(userAgent) ? JSON.stringify([ip, userAgent]) : undefined;
  return entriesOf<Per, unknown>({ ...c.signals, ipAgent, subject: subjectOf(c), action: c.intent.action })
    .flatMap(([name, value]) => (said(value) ? [[name, value] as const] : []));
}

/** How widely a signal is shared. Your own signals go after the caller's device and address. */
const TURNS: Readonly<Partial<Record<Per, number>>> = {
  device: 0, ip: 0, ipAgent: 0, subject: 2, userAgent: 2, hostname: 2, client: 2, channel: 2, action: 3,
};
const turnOf = (signal: Per) => TURNS[signal] ?? 1;

/** What the strategy asks about and this call doesn't say. Without it, a check can't be made. */
function missingFrom(c: Asked, strategy: Strategy): readonly Per[] {
  const present = new Set(signalsOf(c).map(([signal]) => signal));
  const ladders = entriesOf(strategy.escalation ?? {}).flatMap(([signal, ladder]) => (ladder ? [signal] : []));
  return [...new Set([...strategy.limits.map((l) => l.per), ...ladders])].filter((signal) => !present.has(signal));
}
