/** Turns a strategy's limits and ladder for one signal into the numbers and keys that the storage works with. */
import { randomUUID } from 'node:crypto';
import type { JudgeInput } from '../ports/storage.js';
import { toMs } from '../shared/duration.js';
import type { Call } from './call.js';
import type { Keys } from './keys.js';
import { buildAllowance, isBuiltIn, parseStep, buildWindowName } from './strategy/settings.js';
import type { Per, Strategy } from './types.js';

export interface Judging {
  readonly mode: JudgeInput['mode'];
  readonly call: Call;
  readonly strategy: Strategy;
  readonly signal: Per;
  readonly value: string;
  /** Counting it twice under one name counts once. Default: a new one. */
  readonly member?: string | undefined;
}

export function buildJudgeInput(
  keys: Keys,
  { mode, call, strategy, signal, value, member }: Judging,
): JudgeInput {
  const { action } = call.intent;
  const at = (suffix: string) => keys.signal({ signal, value, suffix, strategy });
  const ladder = strategy.escalation?.[signal];
  const burst = buildAllowance(ladder?.burst, 20, '1m');
  const persist = buildAllowance(ladder?.persist, 50, '1h');
  const scope = ladder?.shared ? 'shared' : `action:${action}`;
  // When observing, callers are never told to wait, so they can't be ignoring it.
  const observing = strategy.mode === 'observe';

  const limits = strategy.limits
    .filter(isBuiltIn)
    .filter((l) => l.per === signal && isCountedIn(mode, l.count));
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
    windows: limits.map((l) => ({
      key: at(buildWindowName(action, l.count, l.window)),
      member: l.count === 'distinct' ? keys.subject(call) : (member ?? randomUUID()),
      windowMs: toMs(l.window),
      max: l.max,
      onHit: l.onHit ?? 'wait',
      protectMs: toMs(l.protectFor ?? l.window),
    })),
    ladder: (ladder?.steps ?? []).map(parseStep),
    burst: observing ? 0 : burst.max,
    burstMs: toMs(burst.window),
    persist: observing ? 0 : persist.max,
    persistMs: toMs(persist.window),
    memoryMs: toMs(ladder?.forgetAfter ?? '24h'),
  };
}

/** Requests and failures are counted apart. The other modes count nothing. */
function isCountedIn(mode: JudgeInput['mode'], count: string | undefined) {
  if (mode === 'failure') return count === 'failures';
  return mode === 'request' && count !== 'failures';
}
