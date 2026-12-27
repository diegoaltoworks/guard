import { createHmac, randomUUID } from 'node:crypto';
import { canonical } from './canonical.js';
import { isLive, resolveStrategy } from './resolve.js';
import {
  allowance,
  challengeOf,
  challengeSettings,
  checkStrategy,
  isBuiltIn,
  isExternal,
  limiterOf,
  parseStep,
  windowName,
} from './strategy.js';
import type { Ports } from './strategy.js';
import { entriesOf, isRecord, isSecret } from './typed.js';
import { toMs } from './duration.js';
import { quietly, toLogs, toMetrics } from './observe.js';
import type { BansPort } from '../ports/bans.js';
import type { ChallengePort, IssuedChallenge } from '../ports/challenge.js';
import type {
  AdminCall,
  GuardedCall,
  Detail,
  EventsPort,
  GuardEvent,
  Outcome,
  Step,
} from '../ports/events.js';
import type { LimiterPort } from '../ports/limiter.js';
import type { LoggerPort } from '../ports/logger.js';
import type { MetricsPort } from '../ports/metrics.js';
import type { StrategiesPort } from '../ports/strategies.js';
import type { JudgeInput, Judgement, LadderStep, StoragePort } from '../ports/storage.js';
import type {
  ActionName,
  Asker,
  ChallengeName,
  Intent,
  Duration,
  ExternalLimit,
  Challenged,
  From,
  LimiterName,
  Mode,
  Per,
  RedeemArgs,
  RequestArgs,
  RespondArgs,
  Result,
  RunArgs,
  RunResult,
  Status,
  Stop,
  Strategy,
  StrategySource,
  Wait,
  Allowed,
} from './types.js';

interface Settings {
  readonly storage: StoragePort;
  /** At least 32 characters. Used to hash identifiers before storage. */
  readonly secret: string;
  /** Challenge ports that a strategy can name in `by`, so strategies can be plain JSON. */
  readonly challenges?: { readonly [N in ChallengeName]: ChallengePort };
  /** Limiter ports that a limit can name in `limiter`. */
  readonly limiters?: { readonly [N in LimiterName]: LimiterPort };
  readonly metrics?: MetricsPort;
  readonly logger?: LoggerPort;
  /** Receives every raw event, for alerts or anything the other two don't cover. */
  readonly onEvent?: EventsPort | readonly EventsPort[];
  /** Extra durable ban check, e.g. your database. */
  readonly isBanned?: BansPort;
  /** Keeps background sends alive on serverless platforms, e.g. `waitUntil`. */
  readonly background?: (what: { readonly work: Promise<void> }) => void;
  readonly prefix?: string;
}

export interface GuardOptions<A extends ActionName = ActionName> extends Settings {
  /**
   * The rules for each action, by its name. Any field, or a whole strategy, can be a function
   * of the intent.
   */
  readonly strategies: { readonly [K in A]: StrategySource<K> };
}
export interface LiveGuardOptions<A extends ActionName = ActionName> extends Settings {
  /** A port that supplies the rules. */
  readonly strategies: StrategiesPort<A>;
}

export interface Guard<A extends ActionName = ActionName> {
  request(args: RequestArgs<A>): Promise<Result>;
  respond(args: RespondArgs<A>): Promise<Result>;
  /**
   * Use up the grant that `respond` gave, just before acting. When a grant is needed, exactly one call gets
   * `allowed`; after that the caller must be challenged again. When none is needed, it says so. Issues nothing and counts nothing.
   */
  redeem(args: RedeemArgs<A>): Promise<Result>;
  /**
   * A shortcut: the three calls above in one, for when the action happens right here: request, or respond if
   * there is an answer, then redeem, then `act`. Gives back what `act`
   * returned, as `result`. The caller still has to keep the challenge and send it back.
   * If `act` throws, so does this, and the grant is already used.
   */
  run<T>(args: RunArgs<A, T>): Promise<RunResult<T>>;
  /**
   * Tell the guard about a failure only you can see: it allowed the request, then your own
   * check failed, e.g. a wrong password. Failed `respond` calls are counted for you.
   * Never throws on storage errors.
   */
  reportFailure(args: Asker & { readonly intent: Intent<A> }): Promise<void>;
  /**
   * `signal` is a name from `signals`, or "subject" (as "account:user-42"),
   * or "action". No duration means until `unban`.
   */
  ban(who: {
    readonly signal: Per;
    readonly value: string;
    readonly duration?: Duration | undefined;
  }): Promise<void>;
  unban(who: { readonly signal: Per; readonly value: string }): Promise<void>;
  block(who: {
    readonly signal: Per;
    readonly value: string;
    readonly duration: Duration;
  }): Promise<void>;
  unblock(who: { readonly signal: Per; readonly value: string }): Promise<void>;
}

const allowed: Allowed = { allowed: true };
const denied: Stop = { allowed: false };
const challenged = (id: string): Challenged => ({ allowed: false, challenge: { id } });
const wait = (ms: number): Wait => ({
  allowed: false,
  retryAfter: Math.max(1, Math.ceil(ms / 1000)),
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
type Gate = (
  step: Step,
  signal: Per | undefined,
  check: () => Promise<Finding>,
) => Promise<Finding>;

/** The part of a finding that goes in an event. What the caller is told stays out. */
const seen = ({ outcome, detail, signal, error }: Finding) => ({
  outcome,
  ...(detail && { detail }),
  ...(signal && { signal }),
  ...(error === undefined ? {} : { error }),
});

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
    case 'ban':
      return { outcome: 'banned', detail: detail('ban'), result: denied };
    case 'block':
      return { outcome: 'blocked', detail: detail('block'), result: wait(j.retryMs) };
    case 'wait':
      return { outcome: 'limited', detail: detail('wait'), result: wait(j.retryMs) };
    case 'limited':
      return { outcome: 'limited', detail: 'window_full', result: wait(j.retryMs) };
    case 'challenge':
      return { outcome: 'challenged', detail: detail('challenge') };
    case 'protect':
      return { outcome: 'done', detail: 'protect_started' };
    case 'ok':
      return j.protected ? { outcome: 'passed', detail: 'protected' } : { outcome: 'passed' };
  }
}

/** Like Promise.all, but lets everything finish first so no event arrives late. */
async function settle<const T extends readonly unknown[]>(
  work: T,
): Promise<{ -readonly [K in keyof T]: Awaited<T[K]> }> {
  await Promise.allSettled(work);
  return Promise.all(work);
}

const isPort = (s: GuardOptions['strategies'] | StrategiesPort): s is StrategiesPort =>
  typeof s['get'] === 'function';

export function createGuard<A extends ActionName>(options: LiveGuardOptions<A>): Guard<A>;
// Kept apart, because each gives a far clearer error than the two together.
// eslint-disable-next-line @typescript-eslint/unified-signatures
export function createGuard<A extends ActionName>(options: GuardOptions<A>): Guard<A>;
export function createGuard(options: GuardOptions | LiveGuardOptions): Guard {
  const { storage, secret, isBanned, background, strategies, prefix = 'guard' } = options;
  if (!isSecret(secret)) throw new Error('secret must be at least 32 characters');
  const ports: Ports = { challenges: options.challenges ?? {}, limiters: options.limiters ?? {} };
  const live = isPort(strategies) ? strategies : undefined;
  const fixed = new Map(
    Object.entries(isPort(strategies) ? (strategies.defaults ?? {}) : strategies),
  );
  /** The ones that are the same for every intent. Only these can be checked at startup. */
  const plain = new Map<string, Strategy>();
  const sources = [...fixed].filter(([, source]) => !isLive(source));
  // Twice: the second time, each is also checked against the others.
  for (let round = 0; round < 2; round++) {
    for (const [name, source] of sources) {
      const strategy: unknown = source;
      checkStrategy(name, strategy, ports, () => plain.values());
      plain.set(name, strategy);
    }
  }
  /** The last good strategy from the port, by action. */
  const lastGood = new Map<string, StrategySource>();
  /** Live strategies that have been checked, by the object they came as. */
  const checked = new WeakMap<object, Strategy>();

  const hash = (...parts: string[]) =>
    createHmac('sha256', secret).update(JSON.stringify(parts)).digest('base64url');

  // Identifiers are hashed, so no IPs, emails or references sit in the storage.
  // The {braces} mark which keys belong together, for stores that shard.
  const signalKey = (signal: Per | 'issues', value: string, suffix: string, root = prefix) =>
    `${root}:{${hash('signal', signal, value)}}:${suffix}`;
  const challengeKey = (id: string) => `${prefix}:{${hash('challenge', id)}}:challenge`;
  /** A grant's id starts with its challenge's, because stores that shard must keep the two together. */
  const grantKey = (id: string) => {
    const [challenge, own, ...more] = id.split('.');
    return challenge && own && !more.length
      ? `${prefix}:{${hash('challenge', challenge)}}:grant:${hash('grant', own)}`
      : undefined;
  };
  /** The key for what the caller sent. Undefined if its id is missing or odd, so nothing can match. */
  const keySent = (sent: unknown, keyOf: (id: string) => string | undefined) => {
    const id = idOf(sent);
    return said(id) && id.length <= 100 ? keyOf(id) : undefined;
  };
  /** Observing keeps its own state, so it can never affect a strategy that enforces. */
  const rootOf = (strategy: Strategy) =>
    strategy.mode === 'observe' ? `${prefix}:observe` : prefix;
  /** What a challenge is for. Change anything here, and its answer and its grant are useless. */
  const intentHash = (c: Asked) =>
    hash(
      'intent',
      c.intent.resource,
      c.intent.subject,
      c.intent.action,
      canonical(c.intent.metadata ?? {}),
    );

  function judgeInput(
    mode: JudgeInput['mode'],
    c: Asked,
    strategy: Strategy,
    signal: Per,
    value: string,
  ): JudgeInput {
    const at = (suffix: string) => signalKey(signal, value, suffix, rootOf(strategy));
    const observing = strategy.mode === 'observe';
    const escalation = strategy.escalation?.[signal];
    const burst = allowance(escalation?.burst, 20, '1m');
    const persist = allowance(escalation?.persist, 50, '1h');
    const scope = escalation?.shared ? 'shared' : `action:${c.intent.action}`;
    const windows =
      mode !== 'request' && mode !== 'failure'
        ? []
        : strategy.limits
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
        ban: at('ban'),
        block: at('block'),
        protect: at('protect'),
        strikes: at(`${scope}:strikes`),
        wait: at(`${scope}:wait`),
        challenge: at(`${scope}:challenge`),
        ignored: at(`${scope}:ignored`),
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

  const sinks = [
    options.metrics ? toMetrics(options.metrics) : [],
    options.logger ? toLogs(options.logger) : [],
    options.onEvent ?? [],
  ].flat();
  function emit(event: GuardEvent) {
    for (const sink of sinks) quietly(() => sink({ event: { ...event } }));
  }

  function checkIntent(c: Intent) {
    // Plain JavaScript can pass anything. A field in the wrong place must not be silently ignored.
    if (!isRecord(c)) throw new Error('pass the intent by name: { intent }');
    const extra = Object.keys(c).find((k) => !INTENT_FIELDS.includes(k));
    if (extra !== undefined) throw new Error(`"${extra}" is not part of an intent`);
    if (!c.subject || !c.action || typeof c.action !== 'string') {
      throw new Error('intent needs a subject and an action');
    }
    // As text, every object would be the same subject.
    if (typeof c.subject !== 'string')
      throw new Error('intent.subject must be text, such as "user-42"');
    if (!said(c.resource) || !/^[\w-]+$/.test(c.resource)) {
      throw new Error('intent.resource must name a kind of thing, such as "account"');
    }
    if (c.metadata !== undefined && (typeof c.metadata !== 'object' || Array.isArray(c.metadata))) {
      throw new Error('intent.metadata must be an object');
    }
    canonical(c.metadata ?? {}); // throws on anything that can't be hashed faithfully
    if (!live && !fixed.has(c.action)) throw new Error(`No strategy for action "${c.action}"`);
  }

  /** `strategy` to go by, or `shut` when the mode alone decides. Neither, after a failure with nothing to fall back on. */
  type Loaded = {
    readonly strategy?: Strategy;
    readonly shut?: 'off' | 'closed';
    readonly error?: unknown;
  };

  async function load(c: Asked, call: GuardedCall): Promise<Loaded> {
    const name = c.intent.action;
    const from: From = { intent: c.intent, signals: c.signals };
    const settle = async (source: StrategySource): Promise<Loaded> => {
      const resolved = await resolveStrategy(source, from, call !== 'report_failure');
      if (resolved.shut) return { shut: resolved.shut };
      const { value } = resolved;
      const known = typeof value === 'object' && value !== null ? checked.get(value) : undefined;
      if (known) return { strategy: known };
      checkStrategy(name, value, ports, () => plain.values());
      checked.set(value, value);
      return { strategy: value };
    };
    const strategy = live ? undefined : plain.get(name);
    if (strategy) return { strategy };
    let failure: unknown;
    try {
      const source = live ? await live.get(from) : fixed.get(name);
      if (source === undefined) throw new Error(`No strategy for action "${name}"`);
      const loaded = await settle(source);
      if (live && !live.varies) lastGood.set(name, source);
      return loaded;
    } catch (error) {
      failure = error;
    }
    for (const source of live ? [lastGood.get(name), fixed.get(name)] : []) {
      if (source === undefined) continue;
      try {
        return { ...(await settle(source)), error: failure };
      } catch {
        /* try the next one */
      }
    }
    return { error: failure };
  }

  /** Loads the strategy, applies its mode, then runs the gates. */
  async function handle(
    call: GuardedCall,
    c: Asked,
    onError: (strategy: Strategy) => Result,
    body: (strategy: Strategy, gate: Gate) => Promise<Verdict>,
  ): Promise<Result> {
    checkIntent(c.intent);
    for (const name of RESERVED) {
      if (Object.hasOwn(c.signals, name))
        throw new Error(`"${name}" can't be the name of a signal`);
    }
    const { strategy, shut, error } = await load(c, call);
    const mode = shut ?? strategy?.mode ?? 'enforce';
    if (error !== undefined) {
      emit({
        ...labelsOf(c, call, mode),
        step: 'strategy',
        outcome: 'error',
        detail: 'strategy_error',
        error,
        durationMs: 0,
      });
    }
    const whenDown = mode === 'observe' ? allowed : strategy ? onError(strategy) : denied;
    return run(call, c, mode, whenDown, async (gate) => {
      if (mode === 'off') return { outcome: 'allowed', detail: 'mode_off', result: allowed };
      if (mode === 'closed' && call !== 'report_failure')
        return { outcome: 'blocked', detail: 'mode_closed', result: denied };
      if (!strategy) return { outcome: 'error', detail: 'strategy_error', error, result: denied };
      const missing = missingFrom(c, strategy);
      for (const signal of missing) {
        await gate('signal', signal, () =>
          Promise.resolve({ outcome: 'failed', detail: 'signal_missing' }),
        );
      }
      // A failure is still counted against whatever is there.
      const verdict: Verdict =
        missing[0] !== undefined && call !== 'report_failure'
          ? { outcome: 'failed', detail: 'signal_missing', signal: missing[0], result: denied }
          : await body(strategy, gate);
      // Report what would have happened, and let the caller through.
      return mode === 'observe' ? { ...verdict, result: allowed } : verdict;
    });
  }

  const labelsOf = (c: Asked, call: GuardedCall, mode: Mode) => ({
    action: c.intent.action,
    resource: c.intent.resource,
    call,
    mode,
    correlationId: c.correlationId,
  });

  /** Runs one guard call: an event per gate, then exactly one final event. */
  async function run(
    call: GuardedCall,
    c: Asked,
    mode: Mode,
    onError: Result,
    body: (gate: Gate) => Promise<Verdict>,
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
        emit({
          ...labels,
          step,
          ...by,
          outcome: 'error',
          detail,
          error,
          durationMs: performance.now() - started,
        });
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
    emit({
      ...labels,
      ...seen(verdict),
      ...(call === 'report_failure' ? {} : { status }),
      durationMs: performance.now() - started,
    });
    return { ...result };
  }

  /** Bans, blocks, penalties and counting for one subject, in one storage call. */
  async function judgeSignal(
    mode: JudgeInput['mode'],
    c: Asked,
    strategy: Strategy,
    signal: Per,
    value: string,
  ): Promise<Finding> {
    const [judged, banned] = await Promise.all([
      storage.judge(judgeInput(mode, c, strategy, signal, value)),
      mode === 'check' || mode === 'peek' || mode === 'request'
        ? (isBanned?.({ signal, value }) ?? false)
        : false,
    ]);
    if (banned) return { outcome: 'banned', detail: 'ban_active', result: denied };
    return toFinding(judged);
  }

  async function checkLimiter(
    c: Asked,
    strategy: Strategy,
    limit: ExternalLimit,
  ): Promise<Finding> {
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
      ...entriesOf(strategy.escalation ?? {}).flatMap(([signal, ladder]) =>
        ladder ? [signal] : [],
      ),
    ]);
    const present = signalsOf(c).map(([signal, value]) => ({
      signal,
      value,
      turn: counted.has(signal) ? turnOf(signal) : 0,
    }));
    const limiters = strategy.limits.filter(isExternal);
    const findings: Finding[] = [];
    for (const turn of [...new Set(present.map((p) => p.turn))].sort((a, b) => a - b)) {
      findings.push(
        ...(await settle([
          ...present
            .filter((p) => p.turn === turn)
            .map(({ signal, value }) =>
              gate('signal', signal, () => judgeSignal('request', c, strategy, signal, value)),
            ),
          ...limiters
            .filter((l) => turnOf(l.per) === turn)
            .map((limit) => gate('limiter', limit.per, () => checkLimiter(c, strategy, limit))),
        ])),
      );
      if (worst(findings)) break;
    }
    return findings;
  }

  async function startChallenge(
    c: Asked,
    sent: { readonly challenge: unknown; readonly grant: unknown },
    strategy: Strategy,
    gate: Gate,
  ): Promise<Finding> {
    const settings = challengeSettings(strategy);
    const intent = intentHash(c);
    const old = keySent(sent.challenge, challengeKey);
    const sentId = idOf(sent.challenge);
    if (old && said(sentId)) {
      const issuedFor = await storage.challengeIntent({ key: old });
      if (issuedFor === intent)
        return { outcome: 'challenged', detail: 'challenge_pending', result: challenged(sentId) };
      // The caller has moved on to something else, so nothing from before may still count.
      await storage.remove({ keys: [old] });
    }
    const held = keySent(sent.grant, grantKey);
    if (held) await storage.remove({ keys: [held] });

    const id = randomUUID();
    const key = challengeKey(id);
    // Created first, so an answer can never arrive before it would work.
    await storage.createChallenge({ key, intentHash: intent, ttlMs: settings.expiresMs });
    const issued = issue(strategy, c, describe(c, id), key, gate);
    if (!settings.discreet) return issued;
    // Waiting here would show, by the delay, that the details were right.
    background?.({
      work: issued.then(
        () => {},
        () => {},
      ),
    });
    issued.catch(() => {});
    return { outcome: 'challenged', detail: 'challenge_issued', result: challenged(id) };
  }

  const describe = (c: Asked, id: string): IssuedChallenge => ({
    id,
    resource: c.intent.resource,
    subject: c.intent.subject,
    action: c.intent.action,
    metadata: c.intent.metadata ?? {},
  });

  /** Where the challenges sent for one subject are counted: all of them, or those one source asked for. */
  const issuesKey = (c: Asked, source: readonly string[], suffix: string) =>
    signalKey('issues', JSON.stringify([c.intent.resource, c.intent.subject, ...source]), suffix);

  /** Counts one more challenge for the subject, unless there have been too many. */
  async function countIssue(c: Asked, strategy: Strategy) {
    const settings = challengeSettings(strategy);
    const member = randomUUID();
    const count = (source: readonly string[], max: number) => {
      const at = (suffix: string) => issuesKey(c, source, suffix);
      return storage.judge({
        mode: 'request',
        keys: {
          ban: at('ban'),
          block: at('block'),
          protect: at('known'),
          strikes: at('strikes'),
          wait: at('wait'),
          challenge: at('challenge'),
          ignored: at('ignored'),
          persisted: at('persisted'),
        },
        windows: [
          {
            key: at('issues'),
            member,
            windowMs: settings.issueWindowMs,
            max,
            onHit: 'wait',
            protectMs: 0,
          },
        ],
        ladder: [],
        burst: 0,
        burstMs: 1,
        persist: 0,
        persistMs: 1,
        memoryMs: 1,
      });
    };
    const sources = sourcesOf(c);
    const release = () =>
      Promise.all(
        [[], ...sources].map((source) =>
          storage.uncount({ key: issuesKey(c, source, 'issues'), member }),
        ),
      );

    const shares = await Promise.all(
      sources.map(async (source) => ({
        signal: source[0],
        ...(await count(source, settings.issuePerSource)),
      })),
    );
    const over = shares.filter((s) => s.state !== 'ok').sort((a, b) => b.retryMs - a.retryMs)[0];
    // A source that has passed before has a share of its own, outside the subject's allowance.
    const known = shares.some((s) => s.protected);
    const total =
      over || known ? undefined : { signal: undefined, ...(await count([], settings.issueMax)) };
    const full = over ?? (total && total.state !== 'ok' ? total : undefined);
    if (full) await release();
    return { full, release };
  }

  function issue(
    strategy: Strategy,
    c: Asked,
    challenge: IssuedChallenge,
    key: string,
    gate: Gate,
  ): Promise<Finding> {
    const settings = challengeSettings(strategy);
    return gate('issue', undefined, async () => {
      // When discreet, the challenge stays. No answer to it can be right, and nobody can tell.
      const drop = () => (settings.discreet ? Promise.resolve() : storage.remove({ keys: [key] }));
      const { full, release } = await countIssue(c, strategy);
      if (full) {
        await drop();
        return {
          outcome: 'limited',
          detail: 'issue_limit',
          signal: full.signal,
          result: wait(full.retryMs),
        };
      }
      let sent: unknown;
      try {
        sent = await challengeOf(strategy, ports).issue({
          challenge,
          signals: c.signals,
          expiresInMs: settings.expiresMs,
        });
      } catch (error) {
        await Promise.all([drop(), release()]);
        return { outcome: 'error', detail: 'issue_error', error, result: denied };
      }
      if (sent !== true) {
        // Not counted: only challenges that were sent use up the subject's allowance.
        await Promise.all([drop(), release()]);
        return settings.discreet
          ? { outcome: 'challenged', detail: 'decoy_issued', result: challenged(challenge.id) }
          : { outcome: 'failed', detail: 'no_recipient', result: denied };
      }
      await storage.markIssued({ key });
      return {
        outcome: 'challenged',
        detail: 'challenge_issued',
        result: challenged(challenge.id),
      };
    });
  }

  async function checkAnswer(c: Asked, sent: unknown, strategy: Strategy): Promise<Finding> {
    const settings = challengeSettings(strategy);
    const { id, answer: typed }: Readonly<Record<string, unknown>> = isRecord(sent) ? sent : {};
    const key = keySent(sent, challengeKey);
    if (!key || !said(id)) return { outcome: 'failed', detail: 'answer_missing', result: denied };
    const attempt = await storage.tryChallenge({
      key,
      intentHash: intentHash(c),
      maxTries: settings.maxTries,
    });
    if (attempt.state === 'changed')
      return { outcome: 'failed', detail: 'intent_changed', result: denied };
    if (attempt.state !== 'ok')
      return { outcome: 'failed', detail: `answer_${attempt.state}`, result: denied };

    const again = attempt.last ? denied : challenged(id);
    const finish = async (finding: Finding): Promise<Finding> => {
      if (attempt.last) await storage.remove({ keys: [key] });
      return finding;
    };
    let answer: unknown;
    try {
      answer = await challengeOf(strategy, ports).verify({
        challenge: describe(c, id),
        signals: c.signals,
        answer: typeof typed === 'number' ? String(typed) : said(typed) ? typed : '',
      });
    } catch (error) {
      return finish({ outcome: 'error', detail: 'verify_error', error, result: again });
    }
    // Nothing but true counts, whatever a port returns. And an answer counts only if the challenge was sent.
    if (answer !== true || !attempt.issued) {
      return finish({
        outcome: 'failed',
        detail: attempt.last ? 'answer_exhausted' : 'answer_wrong',
        result: again,
      });
    }
    const grant = { id: `${id}.${randomUUID()}` };
    const at = grantKey(grant.id);
    const [passed] = await Promise.all([
      at !== undefined &&
        storage.passChallenge({ key, grantKey: at, grantMs: settings.validForMs }),
      ...sourcesOf(c).map((source) =>
        storage.put({ key: issuesKey(c, source, 'known'), ttlMs: KNOWN_MS }),
      ),
    ]);
    return passed
      ? { outcome: 'allowed', detail: 'answer_correct', result: { allowed: true, grant } }
      : { outcome: 'failed', detail: 'answer_missing', result: denied };
  }

  /** Adds one to every failure limit whose signal is present. */
  const countFailure = (c: Asked, strategy: Strategy, gate: Gate): Promise<Finding[]> =>
    settle(
      signalsOf(c)
        .filter(([signal]) =>
          strategy.limits.some((l) => isBuiltIn(l) && l.count === 'failures' && l.per === signal),
        )
        .map(([signal, value]) =>
          gate('failure', signal, () => judgeSignal('failure', c, strategy, signal, value)),
        ),
    );

  /**
   * A passed challenge lifts the demand for one, and gives whoever was challenged a fresh
   * window. Other limits keep counting, and strikes stay.
   */
  async function relax(c: Asked, strategy: Strategy, findings: Finding[]) {
    const challenged = new Set(
      findings.filter((f) => f.outcome === 'challenged').map((f) => f.signal),
    );
    await Promise.all(
      signalsOf(c)
        .filter(([signal]) => challenged.has(signal))
        .map(([signal, value]) => {
          const { keys, windows } = judgeInput('request', c, strategy, signal, value);
          return storage.remove({
            keys: [keys.challenge, keys.ignored, keys.persisted, ...windows.map((w) => w.key)],
          });
        }),
    );
  }

  /** Bans and blocks set by hand or by your own code. */
  async function admin(call: AdminCall, signal: Per, change: () => Promise<void>) {
    const started = performance.now();
    const event = { action: 'admin', mode: 'enforce', call, signal } as const;
    try {
      await change();
    } catch (error) {
      emit({
        ...event,
        outcome: 'error',
        detail: 'storage_error',
        error,
        durationMs: performance.now() - started,
      });
      throw error;
    }
    emit({ ...event, outcome: 'done', durationMs: performance.now() - started });
  }

  const guard: Guard = {
    async request({ challenge, grant: held, ...rest }) {
      const c = asked(rest);
      return handle(
        'request',
        c,
        (s) => (s.onStorageError === 'allowed' ? allowed : denied),
        async (strategy, gate) => {
          const settings = strategy.challenge && challengeSettings(strategy);
          const [findings, grant] = await settle([
            judgeAll(c, strategy, gate),
            settings &&
              gate('grant', undefined, async () => {
                const key = keySent(held, grantKey);
                const age = key ? await storage.grantAge({ key, intentHash: intentHash(c) }) : null;
                // Each strategy applies its own validFor, so a lax one can't unlock a strict one.
                return age !== null && age < settings.validForMs
                  ? { outcome: 'passed', detail: 'grant_active' }
                  : { outcome: 'skipped', detail: 'no_grant' };
              }),
          ] as const);

          const stop = worst(findings);
          if (stop) return stop;

          const escalated = findings.find((f) => f.outcome === 'challenged');
          const guarded = findings.find((f) => f.detail === 'protected');
          const hasGrant = grant?.outcome === 'passed';
          if (
            settings &&
            (escalated || ((strategy.level === 'sensitive' || guarded) && !hasGrant))
          ) {
            const cause = (escalated ?? guarded)?.signal;
            if (strategy.mode === 'observe') {
              // Nobody is really challenged, so assume they would have passed.
              if (escalated) await relax(c, strategy, findings);
              return {
                ...(cause ? { signal: cause } : {}),
                outcome: 'challenged',
                detail: 'mode_observe',
                result: allowed,
              };
            }
            const started = await gate('challenge', undefined, () =>
              startChallenge(c, { challenge, grant: held }, strategy, gate),
            );
            return {
              ...(cause ? { signal: cause } : {}),
              ...started,
              result: started.result ?? denied,
            };
          }
          // Validation prevents this. If it ever happens, refuse.
          if (escalated) return { ...escalated, result: denied };
          return {
            outcome: 'allowed',
            result: hasGrant ? { allowed: true, grant: held } : allowed,
          };
        },
      );
    },

    async respond(args) {
      const c = asked(args);
      return handle(
        'respond',
        c,
        () => denied,
        async (strategy, gate) => {
          if (strategy.mode === 'observe')
            return { outcome: 'allowed', detail: 'mode_observe', result: allowed };
          // The strategy may have changed since the challenge was issued. Asking again is safe.
          if (!strategy.challenge)
            return { outcome: 'failed', detail: 'answer_missing', result: denied };
          const stops = await settle(
            signalsOf(c).map(([signal, value]) =>
              gate('signal', signal, () => judgeSignal('peek', c, strategy, signal, value)),
            ),
          );
          // A wait is no reason to refuse an answer. Only blocks and bans are.
          const stop = worst(stops.filter((f) => f.outcome !== 'limited'));
          if (stop) return stop;

          const answer = await gate('verify', undefined, () =>
            checkAnswer(c, args.challenge, strategy),
          );
          if (answer.detail === 'answer_correct') await relax(c, strategy, stops);
          if (answer.detail === 'answer_wrong' || answer.detail === 'answer_exhausted') {
            const counted = await countFailure(c, strategy, gate);
            // One mistake, one strike: skip anyone the failure count has just penalised.
            const struck = new Set(
              counted
                .filter((f) => f.detail?.endsWith('_started') && f.outcome !== 'done')
                .map((f) => f.signal),
            );
            if (answer.detail === 'answer_exhausted') {
              await settle(
                signalsOf(c)
                  .filter(([signal]) => strategy.escalation?.[signal] && !struck.has(signal))
                  .map(([signal, value]) =>
                    gate('strike', signal, () =>
                      judgeSignal('exhausted', c, strategy, signal, value),
                    ),
                  ),
              );
            }
          }
          return { ...answer, result: answer.result ?? denied };
        },
      );
    },

    async redeem({ grant: held, ...rest }) {
      const c = asked(rest);
      return handle(
        'redeem',
        c,
        () => denied,
        async (strategy, gate) => {
          if (strategy.mode === 'observe')
            return { outcome: 'allowed', detail: 'mode_observe', result: allowed };
          const open = strategy.level === 'open';
          // Check first, so a blocked caller doesn't lose the grant.
          const findings = await settle(
            signalsOf(c).map(([signal, value]) =>
              gate('signal', signal, () =>
                judgeSignal(open ? 'peek' : 'check', c, strategy, signal, value),
              ),
            ),
          );
          const stop = worst(findings);
          if (stop) return stop;
          const { validForMs } = challengeSettings(strategy);
          const key = keySent(held, grantKey);
          if (
            open &&
            !findings.some((f) => f.outcome === 'challenged' || f.detail === 'protected')
          ) {
            // Nothing asks for a grant, but don't leave one behind.
            if (key)
              await storage.redeemGrant({ key, intentHash: intentHash(c), maxAgeMs: validForMs });
            return { outcome: 'allowed', detail: 'grant_not_needed', result: allowed };
          }
          const grant = await gate('grant', undefined, async () =>
            key &&
            (await storage.redeemGrant({ key, intentHash: intentHash(c), maxAgeMs: validForMs }))
              ? { outcome: 'allowed', detail: 'grant_redeemed', result: allowed }
              : { outcome: 'failed', detail: 'no_grant', result: denied },
          );
          return { ...grant, result: grant.result ?? denied };
        },
      );
    },

    async run({ act, challenge, ...args }) {
      const answer = challenge?.answer;
      const first =
        challenge && answer !== undefined
          ? await guard.respond({ ...args, challenge: { id: challenge.id, answer } })
          : await guard.request({ ...args, challenge });
      if (!first.allowed) return first;
      const redeemed = await guard.redeem({ ...args, grant: first.grant });
      if (!redeemed.allowed) return redeemed;
      return { allowed: true, result: await act() };
    },

    async reportFailure(args) {
      const c = asked(args);
      await handle(
        'report_failure',
        c,
        () => denied,
        async (strategy, gate) => {
          const findings = await countFailure(c, strategy, gate);
          const cause = worst(findings) ?? findings.find((f) => f.detail === 'protect_started');
          return { outcome: 'done', detail: 'failure_recorded', ...cause, result: denied };
        },
      );
    },

    ban: async ({ signal, value, duration }) => {
      const ttl = duration === undefined ? undefined : toMs(duration);
      return admin('ban', signal, () =>
        storage.put({ key: signalKey(signal, value, 'ban'), ttlMs: ttl }),
      );
    },
    unban: ({ signal, value }) =>
      admin('unban', signal, () => storage.remove({ keys: [signalKey(signal, value, 'ban')] })),
    block: async ({ signal, value, duration }) => {
      const ttl = toMs(duration);
      return admin('block', signal, () =>
        storage.put({ key: signalKey(signal, value, 'block'), ttlMs: ttl }),
      );
    },
    unblock: ({ signal, value }) =>
      admin('unblock', signal, () => storage.remove({ keys: [signalKey(signal, value, 'block')] })),
  };
  return guard;
}

/** One call, as the guard sees it: what is wanted, and who wants it. */
interface Asked extends From {
  readonly correlationId: string | undefined;
}

function asked({
  intent,
  signals = {},
  correlationId,
}: Asker & { readonly intent: Intent }): Asked {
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

/** The id a caller sent back, whatever they sent. */
const idOf = (sent: unknown) => (isRecord(sent) ? sent['id'] : undefined);

/** Every signal this call has, by name. Empty ones, and anything that isn't text, count as missing. */
function signalsOf(c: Asked): readonly (readonly [Per, string])[] {
  const { ip, userAgent } = c.signals;
  const ipAgent = said(ip) && said(userAgent) ? JSON.stringify([ip, userAgent]) : undefined;
  return entriesOf<Per, unknown>({
    ...c.signals,
    ipAgent,
    subject: subjectOf(c),
    action: c.intent.action,
  }).flatMap(([name, value]) => (said(value) ? [[name, value] as const] : []));
}

/** How widely a signal is shared. Your own signals go after the caller's device and address. */
const TURNS: Readonly<Partial<Record<Per, number>>> = {
  device: 0,
  ip: 0,
  ipAgent: 0,
  subject: 2,
  userAgent: 2,
  hostname: 2,
  client: 2,
  channel: 2,
  action: 3,
};
const turnOf = (signal: Per) => TURNS[signal] ?? 1;

/** How long a source is remembered for passing a challenge. */
const KNOWN_MS = 90 * 24 * 60 * 60 * 1000;

/** What tells one caller from another. The rest are shared by many people, or easy to change. */
const sourcesOf = (c: Asked) =>
  signalsOf(c).filter(([signal]) => signal === 'device' || signal === 'ip');

/** What the strategy asks about and this call doesn't say. Without it, a check can't be made. */
function missingFrom(c: Asked, strategy: Strategy): readonly Per[] {
  const present = new Set(signalsOf(c).map(([signal]) => signal));
  const ladders = entriesOf(strategy.escalation ?? {}).flatMap(([signal, ladder]) =>
    ladder ? [signal] : [],
  );
  return [...new Set([...strategy.limits.map((l) => l.per), ...ladders])].filter(
    (signal) => !present.has(signal),
  );
}
