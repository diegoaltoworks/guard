/** What a strategy means: its defaults, and the checks that keep a bad one out. */
import { toMs } from './duration.js';
import { entriesOf, isList, isRecord, oneOf, withMethods } from './typed.js';
import type { ChallengePort } from '../ports/challenge.js';
import type { LimiterPort } from '../ports/limiter.js';
import type { LadderStep } from '../ports/storage.js';
import type { Allowance, BuiltInLimit, Duration, ExternalLimit, Limit, Strategy } from './types.js';

export interface Ports {
  readonly challenges: Readonly<Record<string, ChallengePort>>;
  readonly limiters: Readonly<Record<string, LimiterPort>>;
}

export const isExternal = (l: Limit): l is ExternalLimit => l.limiter !== undefined;
export const isBuiltIn = (l: Limit): l is BuiltInLimit => !isExternal(l);

export function challengeSettings({ challenge: c, level }: Strategy) {
  const issueMax = c?.issues?.max ?? 5;
  return {
    discreet: c?.discreet ?? level === 'open',
    expiresMs: toMs(c?.expires ?? '5m'),
    maxTries: c?.maxTries ?? 5,
    issueMax,
    issuePerSource: c?.issues?.perSource ?? Math.ceil(issueMax / 2),
    issueWindowMs: toMs(c?.issues?.window ?? '1h'),
    validForMs: toMs(c?.validFor ?? '10m'),
  } as const;
}

export const windowName = (action: string, count: BuiltInLimit['count'], window: unknown) =>
  `action:${action}:${count ?? 'attempts'}:${String(toMs(window))}`;

export const allowance = (value: Allowance | undefined, max: number, window: Duration) =>
  typeof value === 'object' ? value : { max: value ?? max, window };

const isTimed = oneOf('wait', 'block', 'ban');
export function parseStep(step: unknown): LadderStep {
  const [kind, duration, ...rest] = typeof step === 'string' ? step.split(' ') : [];
  if (kind === 'challenge' && duration === undefined) return { kind, ms: 0 };
  if (kind === 'ban' && duration === undefined) return { kind, ms: 0 };
  if (isTimed(kind) && duration !== undefined && !rest.length) return { kind, ms: toMs(duration) };
  throw new Error(`Invalid escalation step "${String(step)}"`);
}

const own = <T>(record: Readonly<Record<string, T>>, name: string) =>
  Object.hasOwn(record, name) ? record[name] : undefined;

/** The port itself, or the one a name refers to. */
const challengePort = (by: unknown, ports: Ports) =>
  withMethods<ChallengePort>(
    typeof by === 'string' ? own(ports.challenges, by) : by,
    'issue',
    'verify',
  );
const limiterPort = (limiter: unknown, ports: Ports) =>
  withMethods<LimiterPort>(
    typeof limiter === 'string' ? own(ports.limiters, limiter) : limiter,
    'count',
  );

export function challengeOf(strategy: Strategy, ports: Ports): ChallengePort {
  const port = challengePort(strategy.challenge?.by, ports);
  if (!port) throw new Error('There is no challenge port'); // a checked strategy always has one
  return port;
}
export function limiterOf(limit: ExternalLimit, ports: Ports): LimiterPort {
  const port = limiterPort(limit.limiter, ports);
  if (!port) throw new Error('There is no limiter port');
  return port;
}

/** For a message about something that should have been text. */
const shown = (v: unknown) => (typeof v === 'string' ? v : typeof v);

const isLevel = oneOf('open', 'sensitive');
const isMode = oneOf('enforce', 'observe', 'off', 'closed');
const isOnHit = oneOf('wait', 'escalate', 'protect');
const isCount = oneOf('attempts', 'distinct', 'failures');

const FIELDS = {
  strategy: ['mode', 'level', 'limits', 'escalation', 'challenge', 'onStorageError'],
  limit: ['limiter', 'per', 'count', 'max', 'window', 'onHit', 'protectFor'],
  external: ['per', 'limiter', 'onHit'],
  escalation: ['steps', 'burst', 'persist', 'forgetAfter', 'shared'],
  challenge: ['by', 'discreet', 'expires', 'maxTries', 'issues', 'validFor'],
  window: ['max', 'window'],
  issues: ['max', 'window', 'perSource'],
} as const;

const asksForCode = (s: Strategy, signal: string) =>
  entriesOf(s.escalation ?? {}).some(
    ([name, e]) => name === signal && e?.steps.includes('challenge'),
  );
const isShared = (s: Strategy, signal: string) =>
  entriesOf(s.escalation ?? {}).some(([name, e]) => name === signal && e?.shared === true);

/**
 * Turns anything into a `Strategy`, or throws. Bad configuration should stop the app at
 * startup. A live strategy is checked the same way, and a bad one is never applied. A field
 * that isn't known is an error, because a misspelt rule would otherwise be silently absent.
 */
export function checkStrategy(
  name: string,
  s: unknown,
  ports: Ports,
  others: () => Iterable<Strategy>,
): asserts s is Strategy {
  const fail = (why: string): never => {
    throw new Error(`Strategy for "${name}" ${why}`);
  };
  const object = (v: unknown, kind: keyof typeof FIELDS, what: string) => {
    if (!isRecord(v)) return fail(`needs ${what} to be an object`);
    const known: readonly string[] = FIELDS[kind];
    const extra = Object.keys(v).find((k) => !known.includes(k));
    if (extra !== undefined) fail(`has an unknown field "${extra}" in ${what}`);
    return v;
  };
  const whole = (n: unknown, min: number, what: string) => {
    if (!Number.isInteger(n) || Number(n) < min)
      fail(`needs ${what} to be a whole number of ${String(min)} or more`);
  };
  const optional = (v: unknown, check: (v: unknown) => void) => {
    if (v !== undefined) check(v);
  };
  const flag = (v: unknown, what: string) => {
    if (typeof v !== 'boolean') fail(`needs ${what} to be true or false`);
  };
  const some = (v: unknown, min: number, what: string) => {
    if (!isRecord(v)) {
      whole(v, min, what);
      return;
    }
    const w = object(v, 'window', what);
    whole(w['max'], min, `${what}.max`);
    toMs(w['window']);
  };

  const strategy = object(s, 'strategy', 'the strategy');
  const { level, mode, limits, challenge, onStorageError } = strategy;
  if (!isLevel(level)) fail('needs a level: "open" or "sensitive"');
  if (level === 'sensitive' && challenge === undefined)
    fail('is sensitive, so it needs a challenge');
  if (level === 'sensitive' && onStorageError === 'allowed')
    fail("is sensitive, so it can't allow anything when storage is down");
  if (onStorageError !== undefined && !oneOf('denied', 'allowed')(onStorageError))
    fail('has an unknown onStorageError');
  if (mode !== undefined && !isMode(mode)) fail(`has an unknown mode "${shown(mode)}"`);
  if (!isList(limits) || !limits.length) return fail('needs at least one limit');
  const ladders = strategy['escalation'] === undefined ? {} : strategy['escalation'];
  if (!isRecord(ladders)) return fail('needs escalation to be an object');

  const ids = new Set<string>();
  for (const raw of limits) {
    const external = isRecord(raw) && raw['limiter'] !== undefined;
    const { per, onHit, count, max, window, protectFor, limiter } = object(
      raw,
      external ? 'external' : 'limit',
      'a limit',
    );
    if (typeof per !== 'string' || !per) return fail('has a limit without a "per"');
    if (onHit !== undefined && !isOnHit(onHit)) fail(`has an unknown onHit "${shown(onHit)}"`);
    if (onHit === 'escalate' && ladders[per] === undefined)
      fail(`needs an escalation for "${per}"`);
    if (external) {
      if (!limiterPort(limiter, ports)) fail(`uses an unknown limiter for "${per}"`);
      if (onHit === 'protect') fail(`can't use "protect" with an outside limiter`);
      continue;
    }
    if (count !== undefined && !isCount(count))
      return fail(`has an unknown count "${shown(count)}"`);
    whole(max, 1, 'max');
    if (count === 'failures' && (onHit ?? 'wait') === 'wait')
      fail('has a failure limit, which needs onHit "escalate" or "protect"');
    if (count === 'distinct' && per === 'subject')
      fail('counts distinct subjects per subject, which is always one');
    if (onHit === 'protect' && challenge === undefined)
      fail('uses "protect", so it needs a challenge');
    if (protectFor !== undefined && onHit !== 'protect')
      fail('has protectFor on a limit that does not protect');
    optional(protectFor, toMs);
    const limitId = `${per}:${windowName(name, count, window)}`;
    if (ids.has(limitId)) fail(`has two identical limits on "${per}"`);
    ids.add(limitId);
  }

  for (const [signal, raw] of Object.entries(ladders)) {
    if (raw === undefined) continue;
    const { steps, burst, persist, forgetAfter, shared } = object(
      raw,
      'escalation',
      `the escalation for "${signal}"`,
    );
    if (!isList(steps) || !steps.length) return fail(`has no escalation steps for "${signal}"`);
    steps.forEach(parseStep);
    optional(forgetAfter, toMs);
    optional(burst, (v) => {
      some(v, 0, 'burst');
    });
    optional(persist, (v) => {
      some(v, 0, 'persist');
    });
    optional(shared, (v) => {
      flag(v, 'shared');
    });
    // A shared challenge can be raised by one strategy and met by another.
    const raised =
      steps.includes('challenge') ||
      (shared === true && [...others()].some((o) => isShared(o, signal) && asksForCode(o, signal)));
    if (raised && challenge === undefined)
      fail(`can be asked to challenge "${signal}", so it needs a challenge`);
  }

  if (challenge === undefined) return;
  const { by, discreet, expires, maxTries, issues, validFor } = object(
    challenge,
    'challenge',
    'the challenge',
  );
  if (!challengePort(by, ports)) {
    fail(
      typeof by === 'string'
        ? `names an unknown challenge "${by}"`
        : 'has a challenge without a port that can issue and verify',
    );
  }
  optional(discreet, (v) => {
    flag(v, 'discreet');
  });
  optional(expires, toMs);
  optional(validFor, toMs);
  optional(maxTries, (v) => {
    whole(v, 1, 'maxTries');
  });
  optional(issues, (v) => {
    const w = object(v, 'issues', 'issues');
    whole(w['max'], 1, 'issues.max');
    toMs(w['window']);
    optional(w['perSource'], (n) => {
      whole(n, 1, 'issues.perSource');
      if (Number(n) > Number(w['max'])) fail('lets one source use more issues than there are');
    });
  });
}
