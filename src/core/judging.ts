/** Judges each signal of a call: bans, blocks, penalties, limits and failures. */
import type { BansPort } from '../ports/bans.js';
import type { JudgeInput, StoragePort } from '../ports/storage.js';
import { buildSignals } from './call.js';
import type { SignalValue } from './call.js';
import { denied, buildSignalFinding, wait, findWorst } from './finding.js';
import type { Finding, SignalFinding } from './finding.js';
import { buildJudgeInput } from './judge-input.js';
import type { Keys, Turn } from './keys.js';
import type { Run } from './pipeline.js';
import type { Receipts } from './receipts.js';
import { requireLimiter } from './strategy/named-ports.js';
import type { NamedPorts } from './strategy/named-ports.js';
import {
  buildChallengeSettings,
  isBuiltIn,
  isExternal,
  findLadderSignals,
} from './strategy/settings.js';
import { together } from './together.js';
import type { ExternalLimit, Per, Strategy } from './types.js';

/** How widely a signal is shared. Your own signals go after the caller's device and address. */
const TURNS: Readonly<Partial<Record<Per, Turn>>> = {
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
const chooseTurn = (signal: Per): Turn => TURNS[signal] ?? 1;

const nextTurn = { 0: 1, 1: 2, 2: 3, 3: 4, 4: 4 } as const;

const isChallenged = (f: Finding) => f.outcome === 'challenged';

const hasBanCheck = (mode: JudgeInput['mode']) =>
  mode === 'check' || mode === 'peek' || mode === 'request';

const unpenalised = { isProtected: false, penalised: false } as const;

export function createJudging({
  storage,
  keys,
  ports,
  isBanned,
  receipts,
}: {
  readonly storage: StoragePort;
  readonly keys: Keys;
  readonly ports: NamedPorts;
  readonly isBanned: BansPort | undefined;
  readonly receipts: Receipts;
}) {
  /** Bans, blocks, penalties and counting for one signal, in one storage call. */
  async function judgeSignal(
    { call, strategy }: Run,
    mode: JudgeInput['mode'],
    [signal, value]: SignalValue,
    member?: string,
  ): Promise<SignalFinding> {
    const [judgement, banned] = await Promise.all([
      storage.judge(buildJudgeInput(keys, { mode, call, strategy, signal, value, member })),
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
    member?: string,
  ) =>
    together(
      signals.map((signal) =>
        run.gate({ step, signal: signal[0], check: () => judgeSignal(run, mode, signal, member) }),
      ),
    );

  /** One turn: every signal in it, and every outside limiter, side by side. With a challenge's id, each counts it once. */
  async function countTurn(run: Run, turn: Turn, signals: readonly SignalValue[], id?: string) {
    const limiters = run.strategy.limits.filter(isExternal);
    const count = (limit: ExternalLimit) => {
      if (id === undefined) return countInLimiter(run, limit);
      const { expiresMs: ttlMs } = buildChallengeSettings(run.strategy);
      return receipts.countOnce(
        { id, name: `${limit.per}:${String(limiters.indexOf(limit))}`, ttlMs },
        {
          count: () => countInLimiter(run, limit),
          counted: { ...unpenalised, outcome: 'passed' },
        },
      );
    };
    const [judged, limited] = await together([
      judgeEach(run, 'signal', 'request', signals, id),
      together(
        limiters
          .filter((limit) => chooseTurn(limit.per) === turn)
          .map((limit) =>
            run.gate({
              step: 'limiter',
              signal: limit.per,
              check: () => count(limit),
            }),
          ),
      ),
    ]);
    return [...judged, ...limited];
  }

  /** The signals of a call by turn. Those with nothing to count go first, so they add no round trip. */
  function planTurns({ call, strategy }: Run) {
    const counted = countedSignals(strategy);
    const plan = new Map<Turn, SignalValue[]>();
    for (const found of buildSignals(call)) {
      const turn = counted.has(found[0]) ? chooseTurn(found[0]) : 0;
      plan.set(turn, [...(plan.get(turn) ?? []), found]);
    }
    return [...plan].sort(([a], [b]) => a - b);
  }

  return {
    /**
     * Checks the caller first, and what everyone shares last, stopping at the first refusal. So a
     * caller who is refused never uses up a limit that others need. Nor does one who must pass a
     * challenge first: from there on, it only looks for bans and penalties. `uncounted` is the
     * first turn that was left out, for `countRest` to count once the challenge is passed.
     */
    async countRequest(
      run: Run,
    ): Promise<{ readonly findings: readonly SignalFinding[]; readonly uncounted: Turn }> {
      const findings: SignalFinding[] = [];
      let uncounted: Turn = 4;
      for (const [turn, signals] of planTurns(run)) {
        const isCounting = turn < uncounted;
        const found = isCounting
          ? await countTurn(run, turn, signals)
          : await judgeEach(run, 'signal', 'peek', signals);
        findings.push(...found);
        if (findWorst(findings)) break;
        // When observing, nobody is really challenged, so everything counts.
        if (isCounting && run.strategy.mode !== 'observe' && found.some(isChallenged))
          uncounted = nextTurn[turn];
      }
      return { findings, uncounted };
    },

    /** Counts what `countRequest` left out, as one entry for the challenge however often it is done. */
    async countRest(
      run: Run,
      { uncounted, id }: { readonly uncounted: Turn; readonly id: string },
    ): Promise<readonly SignalFinding[]> {
      const count = async () => {
        const findings: SignalFinding[] = [];
        for (const [turn, signals] of planTurns(run)) {
          if (turn < uncounted) continue;
          findings.push(...(await countTurn(run, turn, signals, id)));
          if (findWorst(findings)) break;
        }
        return findings;
      };
      // Storage knows an entry it has seen. An outside limiter doesn't, so answers must not reach it together.
      const asksLimiter = run.strategy.limits.some(
        (limit) => isExternal(limit) && chooseTurn(limit.per) >= uncounted,
      );
      return asksLimiter ? receipts.inTurn(id, count) : count();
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
      const met = new Set(findings.filter(isChallenged).map((f) => f.signal));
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
