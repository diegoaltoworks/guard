/** Runs a call as a list of gates: an event for each one, then exactly one final event. */
import type { EventsPort, GuardEvent, GuardedCall, Step } from '../ports/events.js';
import { quietly } from '../shared/quietly.js';
import { OutOfTime } from '../shared/time-limit.js';
import type { TimeLimit } from '../shared/time-limit.js';
import type { Call } from './call.js';
import { buildEventFields, denied } from './finding.js';
import type { Finding, Verdict } from './finding.js';
import { toLogs, toMetrics } from './observe.js';
import type { GuardOptions, Mode, Per, Result } from './types.js';

export type Emit = (event: GuardEvent) => void;

export function createEmit({
  metrics,
  logger,
  onEvent,
}: Pick<GuardOptions, 'metrics' | 'logger' | 'onEvent'>): Emit {
  const sinks: readonly EventsPort[] = [
    metrics ? toMetrics(metrics) : [],
    logger ? toLogs(logger) : [],
    onEvent ?? [],
  ].flat();
  return (event) => {
    for (const sink of sinks) quietly(() => sink({ event: { ...event } }));
  };
}

/** Makes one check and reports it. The signal it is about is added to the finding. */
export type Gate = <F extends Finding>(gate: {
  readonly step: Step;
  readonly signal?: Per;
  readonly check: () => Promise<F>;
}) => Promise<F>;

export interface Labels {
  readonly call: Call;
  readonly kind: GuardedCall;
  readonly mode: Mode;
}
export const buildLabels = ({ call: { intent, correlationId }, kind, mode }: Labels) => ({
  action: intent.action,
  resource: intent.resource,
  call: kind,
  mode,
  correlationId,
});

export async function runGates(
  emit: Emit,
  {
    whenDown,
    time,
    body,
    ...about
  }: Labels & {
    /** The answer if the storage fails. */
    readonly whenDown: Result;
    readonly time: TimeLimit;
    readonly body: (gate: Gate, commit: (verdict: Verdict) => void) => Promise<Verdict>;
  },
): Promise<Result> {
  const labels = buildLabels(about);
  let isChallenging = false;
  let committed: Verdict | undefined;
  const gate: Gate = async ({ step, signal, check }) => {
    if (step === 'challenge') isChallenging = true;
    const elapsed = startStopwatch();
    const by = signal === undefined ? {} : { signal };
    try {
      const finding = await check();
      emit({ ...labels, step, ...by, ...buildEventFields(finding), durationMs: elapsed() });
      return { ...by, ...finding };
    } catch (error) {
      const failure = { outcome: 'error', detail: 'storage_error', error } as const;
      emit({ ...labels, step, ...by, ...failure, durationMs: elapsed() });
      throw error;
    }
  };

  const commit = (verdict: Verdict) => {
    committed = verdict;
  };

  const elapsed = startStopwatch();
  const verdict = await time.within(body(gate, commit)).catch((error: unknown): Verdict => {
    if (committed) return { ...committed, error };
    const isLate = error instanceof OutOfTime;
    return {
      outcome: 'error',
      detail: isLate ? 'timeout' : 'storage_error',
      error,
      // Slow issuing is no reason to let someone skip the challenge.
      result: isLate && isChallenging ? denied : whenDown,
    };
  });
  const { result } = verdict;
  const status = result.allowed ? 'allowed' : 'denied';
  emit({
    ...labels,
    ...buildEventFields(verdict),
    ...(about.kind === 'report_failure' ? {} : { status }),
    durationMs: elapsed(),
  });
  return { ...result };
}

export function startStopwatch() {
  const started = performance.now();
  return () => performance.now() - started;
}
