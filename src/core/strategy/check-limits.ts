import { oneOf, isRecord } from '../../shared/typed.js';
import { describeValue } from './checker.js';
import type { Checker } from './checker.js';
import { findLimiter } from './named-ports.js';
import type { NamedPorts } from './named-ports.js';
import { buildWindowName } from './settings.js';

const isOnHit = oneOf('wait', 'escalate', 'protect');
const isCount = oneOf('attempts', 'distinct', 'failures');

interface LimitsToCheck {
  readonly action: string;
  readonly limits: readonly unknown[];
  readonly ladders: Readonly<Record<string, unknown>>;
  readonly hasChallenge: boolean;
  readonly ports: NamedPorts;
}

export function checkLimits(check: Checker, { action, limits, ...rest }: LimitsToCheck) {
  const seen = new Set<string>();
  for (const limit of limits) {
    const id = checkLimit(check, limit, action, rest);
    if (id === undefined) continue;
    if (seen.has(id.key)) check.fail(`has two identical limits on "${id.per}"`);
    seen.add(id.key);
  }
}

/** Returns what tells it from the others. An outside limiter counts for itself, so it has nothing to tell. */
function checkLimit(
  check: Checker,
  raw: unknown,
  action: string,
  { ladders, hasChallenge, ports }: Omit<LimitsToCheck, 'action' | 'limits'>,
) {
  const { fail } = check;
  const isExternal = isRecord(raw) && raw['limiter'] !== undefined;
  const limit = check.object(raw, isExternal ? 'external' : 'limit', 'a limit');
  const { per, onHit, count, max, window, protectFor, limiter } = limit;

  if (typeof per !== 'string' || !per) return fail('has a limit without a "per"');
  if (onHit !== undefined && !isOnHit(onHit))
    fail(`has an unknown onHit "${describeValue(onHit)}"`);
  if (onHit === 'escalate' && ladders[per] === undefined) fail(`needs an escalation for "${per}"`);
  if (isExternal) {
    if (!findLimiter(limiter, ports)) fail(`uses an unknown limiter for "${per}"`);
    if (onHit === 'protect') fail(`can't use "protect" with an outside limiter`);
    return undefined;
  }

  if (count !== undefined && !isCount(count))
    return fail(`has an unknown count "${describeValue(count)}"`);
  check.whole(max, 1, 'max');
  if (count === 'failures' && (onHit ?? 'wait') === 'wait')
    fail('has a failure limit, which needs onHit "escalate" or "protect"');
  if (count === 'distinct' && per === 'subject')
    fail('counts distinct subjects per subject, which is always one');
  if (onHit === 'protect' && !hasChallenge) fail('uses "protect", so it needs a challenge');
  if (protectFor !== undefined && onHit !== 'protect')
    fail('has protectFor on a limit that does not protect');
  check.duration(protectFor);
  return { per, key: `${per}:${buildWindowName(action, count, window)}` };
}
