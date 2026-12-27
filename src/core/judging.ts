/** Judges each signal of a call: bans, blocks, penalties, limits and failures. */
import type { BansPort } from '../ports/bans.js';
import type { JudgeInput, StoragePort } from '../ports/storage.js';
import { buildSignals } from './call.js';
import type { SignalValue } from './call.js';
import { denied, buildSignalFinding, wait, findWorst } from './finding.js';
import type { Finding, SignalFinding } from './finding.js';
import { buildJudgeInput } from './judge-input.js';
import type { Keys } from './keys.js';
import type { Run } from './pipeline.js';
import { requireLimiter } from './strategy/named-ports.js';
import type { NamedPorts } from './strategy/named-ports.js';
import { isBuiltIn, isExternal, findLadderSignals } from './strategy/settings.js';
import { together } from './together.js';
import type { ExternalLimit, Per, Strategy } from './types.js';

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
const chooseTurn = (signal: Per) => TURNS[signal] ?? 1;

const hasBanCheck = (mode: JudgeInput['mode']) =>
  mode === 'check' || mode === 'peek' || mode === 'request';

const unpenalised = { isProtected: false, penalised: false } as const;

export function createJudging({
  storage,
  keys,
  ports,
  isBanned,
}: {
  readonly storage: StoragePort;
  readonly keys: Keys;
  readonly ports: NamedPorts;
  readonly isBanned: BansPort | undefined;
}) {
  /** Bans, blocks, penalties and counting for one signal, in one storage call. */
  async function judgeSignal(
    { call, strategy }: Run,
    mode: JudgeInput['mode'],
    [signal, value]: SignalValue,
  ): Promise<SignalFinding> {
    const [judgement, banned] = await Promise.all([
      storage.judge(buildJudgeInput(keys, { mode, call, strategy, signal, value })),
      hasBanCheck(mode) && (isBanned?.({ signal, value }) ?? false),
    ]);
    if (banned) return { ...unpenalised, outcome: 'banned', detail: 'ban_active', result: denied };
    return buildSignalFinding(judgement);
  }

  async function countInLimiter(run: Run, limit: ExternalLimit): Promise<SignalFinding> {
    const { call, strategy } = run;
    const found = buildSignals(call).find(([signal]) => signal === limit.per);
    if (!found) throw new Error(`There is no "${limit.per}"`); // the pipeline has refused already
    const [signal, value] = found;
    const key = keys.signal({ signal, value, suffix: call.intent.action, strategy });
    const { ok, retryMs } = await requireLimiter(limit, ports).count({ key });
    if (ok) return { ...unpenalised, outcome: 'passed' };
    if (limit.onHit === 'escalate') return judgeSignal(run, 'strike', found);
    return { ...unpenalised, outcome: 'limited', detail: 'external_limit', result: wait(retryMs) };
  }

  const judgeEach = (
    run: Run,
    step: 'signal' | 'failure' | 'strike',
    mode: JudgeInput['mode'],
    signals: readonly SignalValue[],
  ) =>
    together(
      signals.map((signal) =>
        run.gate({ step, signal: signal[0], check: () => judgeSignal(run, mode, signal) }),
      ),
    );

  return {
    /**
     * Checks the caller first, and what everyone shares last, stopping at the first refusal. So a
     * caller who is refused never uses up a limit that others need. Signals with nothing to count
     * go first too, so a strategy with no shared limits costs one round trip.
     */
    async countRequest(run: Run): Promise<readonly SignalFinding[]> {
      const { call, strategy, gate } = run;
      const counted = countedSignals(strategy);
      const turn = ([signal]: SignalValue) => (counted.has(signal) ? chooseTurn(signal) : 0);
      const signals = buildSignals(call);
      const limiters = strategy.limits.filter(isExternal);

      const findings: SignalFinding[] = [];
      for (const now of [...new Set(signals.map(turn))].sort((a, b) => a - b)) {
        const [judged, limited] = await together([
          judgeEach(
            run,
            'signal',
            'request',
            signals.filter((s) => turn(s) === now),
          ),
          together(
            limiters
              .filter((limit) => chooseTurn(limit.per) === now)
              .map((limit) =>
                gate({
                  step: 'limiter',
                  signal: limit.per,
                  check: () => countInLimiter(run, limit),
                }),
              ),
          ),
        ]);
        findings.push(...judged, ...limited);
        if (findWorst(findings)) break;
      }
      return findings;
    },

    /** Counts nothing. `peek` also looks for a wait or a challenge, `check` only for a block or a ban. */
    look: (run: Run, mode: 'peek' | 'check') =>
      judgeEach(run, 'signal', mode, buildSignals(run.call)),

    /** Adds one to every failure limit whose signal is present. */
    countFailure(run: Run): Promise<readonly SignalFinding[]> {
      const hasFailureLimit = (signal: Per) =>
        run.strategy.limits.some((l) => isBuiltIn(l) && l.count === 'failures' && l.per === signal);
      const signals = buildSignals(run.call).filter(([signal]) => hasFailureLimit(signal));
      return judgeEach(run, 'failure', 'failure', signals);
    },

    /** Running out of tries is a strike on every ladder, except for signals that have just been penalised. */
    async strikeExhausted(run: Run, justPenalised: ReadonlySet<Per | undefined>) {
      const signals = buildSignals(run.call).filter(
        ([signal]) => run.strategy.escalation?.[signal] && !justPenalised.has(signal),
      );
      await judgeEach(run, 'strike', 'exhausted', signals);
    },

    /**
     * A passed challenge lifts the demand for one, and gives whoever was challenged a fresh
     * window. Other limits keep counting, and strikes stay.
     */
    async relax({ call, strategy }: Run, findings: readonly Finding[]) {
      const met = new Set(findings.filter((f) => f.outcome === 'challenged').map((f) => f.signal));
      const signals = buildSignals(call).filter(([signal]) => met.has(signal));
      await Promise.all(
        signals.map(([signal, value]) => {
          const input = buildJudgeInput(keys, { mode: 'request', call, strategy, signal, value });
          const { challenge, ignored, persisted } = input.keys;
          const windows = input.windows.map((w) => w.key);
          return storage.remove({ keys: [challenge, ignored, persisted, ...windows] });
        }),
      );
    },
  };
}
export type Judge = ReturnType<typeof createJudging>;

/** The signals whose turn matters, because judging them can use up a limit or start a penalty. */
const countedSignals = (strategy: Strategy): ReadonlySet<Per> =>
  new Set([
    ...strategy.limits.filter((l) => l.count !== 'failures').map((l) => l.per),
    ...findLadderSignals(strategy),
  ]);
