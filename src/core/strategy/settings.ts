/** What a strategy means, with its defaults filled in. */
import type { LadderStep } from '../../ports/storage.js';
import { toMs } from '../../shared/duration.js';
import { entriesOf, oneOf } from '../../shared/typed.js';
import type { SignalFinding } from '../finding.js';
import type {
  Allowance,
  BuiltInLimit,
  Duration,
  ExternalLimit,
  Limit,
  Per,
  Strategy,
} from '../types.js';

export const isExternal = (l: Limit): l is ExternalLimit => l.limiter !== undefined;
export const isBuiltIn = (l: Limit): l is BuiltInLimit => !isExternal(l);

export function buildChallengeSettings({ challenge: c, level }: Strategy) {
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

export const buildWindowName = (action: string, count: BuiltInLimit['count'], window: unknown) =>
  `action:${action}:${count ?? 'attempts'}:${String(toMs(window))}`;

export const buildAllowance = (value: Allowance | undefined, max: number, window: Duration) =>
  typeof value === 'object' ? value : { max: value ?? max, window };

/** The signals that have a ladder. */
export const findLadderSignals = (strategy: Strategy): readonly Per[] =>
  entriesOf(strategy.escalation ?? {}).flatMap(([signal, ladder]) => (ladder ? [signal] : []));

/** Whether only a passed challenge will do. Protection says nothing to an action with no way to challenge. */
export const needsChallenge = (
  { level, challenge }: Strategy,
  findings: readonly SignalFinding[],
): boolean =>
  level === 'sensitive' ||
  findings.some((f) => f.outcome === 'challenged' || (challenge !== undefined && f.isProtected));

const isTimed = oneOf('wait', 'block', 'ban');
export function parseStep(step: unknown): LadderStep {
  const [kind, duration, ...rest] = typeof step === 'string' ? step.split(' ') : [];
  if (kind === 'challenge' && duration === undefined) return { kind, ms: 0 };
  if (kind === 'ban' && duration === undefined) return { kind, ms: 0 };
  if (isTimed(kind) && duration !== undefined && !rest.length) return { kind, ms: toMs(duration) };
  throw new Error(`Invalid escalation step "${String(step)}"`);
}
