/** What every guarded call goes through: check it, load its strategy, apply the mode, then do its own part. */
import type { GuardedCall } from '../ports/events.js';
import { checkSignalNames, findMissingSignals } from './call.js';
import type { Call } from './call.js';
import { allowed, denied } from './finding.js';
import type { Verdict } from './finding.js';
import { buildLabels, runGates } from './report.js';
import type { Emit, Gate } from './report.js';
import type { Loaded, StrategyLoader } from './strategy/load.js';
import { startTimeLimit } from '../shared/time-limit.js';
import type { TimeLimit } from '../shared/time-limit.js';
import type { Result, Strategy } from './types.js';

/** One call in progress, with the rules that apply to it. */
export interface Run {
  readonly call: Call;
  readonly strategy: Strategy;
  readonly gate: Gate;
  /** From here on this is the answer, whatever fails or however long the rest takes. */
  readonly commit: (verdict: Verdict) => void;
  /** Whether the caller has been answered already, because the time was up. */
  readonly isOver: () => boolean;
}

export interface Handling {
  readonly kind: GuardedCall;
  readonly call: Call;
  /** The answer if the storage fails. Default: denied. */
  readonly whenDown?: (strategy: Strategy) => Result;
  readonly body: (run: Run) => Promise<Verdict>;
}
export type Pipeline = (handling: Handling) => Promise<Result>;

export function createPipeline(
  strategies: StrategyLoader,
  emit: Emit,
  timeoutMs: number | undefined,
): Pipeline {
  async function handle({ kind, call, whenDown, body }: Handling, time: TimeLimit) {
    const { action } = call.intent;
    if (!strategies.mayHave(action)) throw new Error(`No strategy for action "${action}"`);
    checkSignalNames(call);

    const isReport = kind === 'report_failure';
    const from = { intent: call.intent, signals: call.signals };
    const { strategy, shut, error } = await time
      .within(strategies.load({ from, closedEnds: !isReport }))
      .catch((error: unknown): Loaded => ({ error }));
    const mode = shut ?? strategy?.mode ?? 'enforce';
    const labels = { call, kind, mode };
    const failure = { outcome: 'error', detail: 'strategy_error', error } as const;
    if (error !== undefined)
      emit({ ...buildLabels(labels), step: 'strategy', ...failure, durationMs: 0 });

    const answerWhenDown = () => {
      if (mode === 'observe') return allowed;
      return (strategy && whenDown?.(strategy)) ?? denied;
    };
    return runGates(emit, {
      ...labels,
      whenDown: answerWhenDown(),
      time,
      body: async (gate, commit): Promise<Verdict> => {
        if (mode === 'off') return { outcome: 'allowed', detail: 'mode_off', result: allowed };
        if (mode === 'closed' && !isReport)
          return { outcome: 'blocked', detail: 'mode_closed', result: denied };
        if (!strategy) return { ...failure, result: denied };

        const run: Run = { call, strategy, gate, commit, isOver: time.isOver };
        const missing = await reportMissing(run);
        // A failure is still counted against whatever is there.
        const verdict = missing && !isReport ? missing : await body(run);
        // Report what would have happened, and let the caller through.
        return mode === 'observe' ? { ...verdict, result: allowed } : verdict;
      },
    });
  }

  return async (handling) => {
    const time = startTimeLimit(timeoutMs);
    try {
      return await handle(handling, time);
    } finally {
      time.end();
    }
  };
}

/** An event for each signal that the strategy needs and the call lacks. */
async function reportMissing({ call, strategy, gate }: Run): Promise<Verdict | undefined> {
  const missing = findMissingSignals(call, strategy);
  const finding = { outcome: 'failed', detail: 'signal_missing' } as const;
  for (const signal of missing)
    await gate({ step: 'signal', signal, check: () => Promise.resolve(finding) });
  return missing[0] === undefined ? undefined : { ...finding, signal: missing[0], result: denied };
}
