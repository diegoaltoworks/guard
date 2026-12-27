import { isList, isRecord, oneOf } from '../../shared/typed.js';
import type { Strategy } from '../types.js';
import { checkChallenge } from './check-challenge.js';
import { checkEscalation } from './check-escalation.js';
import { checkLimits } from './check-limits.js';
import { createChecker, describeValue } from './checker.js';
import type { Checker } from './checker.js';
import type { NamedPorts } from './named-ports.js';

const isLevel = oneOf('open', 'sensitive');
const isMode = oneOf('enforce', 'observe', 'off', 'closed');
const isGrants = oneOf('challenged', 'always');
const isStorageErrorResult = oneOf('denied', 'allowed');

/**
 * Turns anything into a `Strategy`, or throws. Bad configuration should stop the app at
 * startup. A live strategy is checked the same way, and a bad one is never applied.
 */
export function checkStrategy(
  action: string,
  value: unknown,
  ports: NamedPorts,
  others: () => Iterable<Strategy>,
): asserts value is Strategy {
  const check = createChecker(action);
  const strategy = check.object(value, 'strategy', 'the strategy');
  checkLevel(check, strategy);

  const { limits, escalation: ladders = {}, challenge } = strategy;
  if (!isList(limits) || !limits.length) return check.fail('needs at least one limit');
  if (!isRecord(ladders)) return check.fail('needs escalation to be an object');
  const hasChallenge = challenge !== undefined;
  checkLimits(check, { action, limits, ladders, hasChallenge, ports });
  checkEscalation(check, { ladders, hasChallenge, others });
  if (hasChallenge) checkChallenge(check, challenge, ports);
}

function checkLevel({ fail }: Checker, strategy: Readonly<Record<string, unknown>>) {
  const { level, mode, challenge, grants, onStorageError } = strategy;
  if (!isLevel(level)) fail('needs a level: "open" or "sensitive"');
  if (level === 'sensitive' && challenge === undefined)
    fail('is sensitive, so it needs a challenge');
  if (level === 'sensitive' && onStorageError === 'allowed')
    fail("is sensitive, so it can't allow anything when storage is down");
  if (grants !== undefined && !isGrants(grants))
    fail(`has an unknown grants "${describeValue(grants)}"`);
  if (grants === 'always' && onStorageError === 'allowed')
    fail("always gives a grant, so it can't allow anything when storage is down");
  if (onStorageError !== undefined && !isStorageErrorResult(onStorageError))
    fail('has an unknown onStorageError');
  if (mode !== undefined && !isMode(mode)) fail(`has an unknown mode "${describeValue(mode)}"`);
}
