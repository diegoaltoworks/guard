import { entriesOf, isList } from '../../shared/typed.js';
import type { Strategy } from '../types.js';
import type { Checker } from './checker.js';
import { parseStep } from './settings.js';

interface LaddersToCheck {
  readonly ladders: Readonly<Record<string, unknown>>;
  readonly hasChallenge: boolean;
  readonly others: () => Iterable<Strategy>;
}

export function checkEscalation(check: Checker, { ladders, hasChallenge, others }: LaddersToCheck) {
  for (const [signal, raw] of Object.entries(ladders)) {
    if (raw === undefined) continue;
    const ladder = check.object(raw, 'escalation', `the escalation for "${signal}"`);
    const { steps, burst, persist, forgetAfter, shared } = ladder;
    if (!isList(steps) || !steps.length)
      return void check.fail(`has no escalation steps for "${signal}"`);
    steps.forEach(parseStep);
    check.duration(forgetAfter);
    check.allowance(burst, 'burst');
    check.allowance(persist, 'persist');
    check.flag(shared, 'shared');
    // A shared challenge can be raised by one strategy and met by another.
    const canChallenge =
      steps.includes('challenge') ||
      (shared === true && [...others()].some((other) => hasSharedChallenge(other, signal)));
    if (canChallenge && !hasChallenge)
      check.fail(`can be asked to challenge "${signal}", so it needs a challenge`);
  }
}

const hasSharedChallenge = (strategy: Strategy, signal: string) =>
  entriesOf(strategy.escalation ?? {}).some(
    ([name, ladder]) => name === signal && ladder?.shared && ladder.steps.includes('challenge'),
  );
