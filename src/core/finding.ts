/** What a gate or a call found, and how findings become an answer. */
import type { Detail, Outcome } from '../ports/events.js';
import type { Judgement, LadderStep } from '../ports/storage.js';
import type { Allowed, Challenged, Per, Result, Stop, Wait } from './types.js';

export const allowed: Allowed = { allowed: true };
export const denied: Stop = { allowed: false };
export const challenged = (id: string): Challenged => ({ allowed: false, challenge: { id } });
export const wait = (ms: number): Wait => ({
  allowed: false,
  retryAfter: Math.max(1, Math.ceil(ms / 1000)),
});

export interface Finding {
  readonly outcome: Outcome;
  /** Says why, in events. Nothing may be decided by it: use `outcome`, or a field with a type of its own. */
  readonly detail?: Detail;
  readonly signal?: Per | undefined;
  readonly error?: unknown;
  /** Ends the call, with this as the answer. */
  readonly result?: Result;
}
/** The finding that ends a call. */
export type Verdict = Finding & { readonly result: Result };

/** What is known about one signal. */
export interface SignalFinding extends Finding {
  /** Too many failures against it, so everyone needs a challenge. */
  readonly isProtected: boolean;
  /** This call started a wait, a challenge, a block or a ban. */
  readonly penalised: boolean;
}

/** The part that goes in an event. What the caller is told stays out. */
export const buildEventFields = ({ outcome, detail, signal, error }: Finding) => ({
  outcome,
  ...(detail && { detail }),
  ...(signal && { signal }),
  ...(error === undefined ? {} : { error }),
});

export function buildSignalFinding(judgement: Judgement): SignalFinding {
  const { state, started } = judgement;
  return {
    ...describeState(judgement),
    isProtected: state === 'ok' && judgement.protected,
    penalised: started && state !== 'protect',
  };
}

function describeState({ state, started, retryMs, burst, protected: held }: Judgement): Finding {
  const detail = (kind: LadderStep['kind']): Detail =>
    burst ? 'burst' : `${kind}_${started ? 'started' : 'active'}`;
  switch (state) {
    case 'ban':
      return { outcome: 'banned', detail: detail('ban'), result: denied };
    case 'block':
      return { outcome: 'blocked', detail: detail('block'), result: wait(retryMs) };
    case 'wait':
      return { outcome: 'limited', detail: detail('wait'), result: wait(retryMs) };
    case 'limited':
      return { outcome: 'limited', detail: 'window_full', result: wait(retryMs) };
    case 'challenge':
      return { outcome: 'challenged', detail: detail('challenge') };
    case 'protect':
      return { outcome: 'done', detail: 'protect_started' };
    case 'ok':
      return held ? { outcome: 'passed', detail: 'protected' } : { outcome: 'passed' };
  }
}

const severity: Partial<Record<Outcome, number>> = { limited: 1, blocked: 2, banned: 3 };

/** The most serious refusal, and the longest wait among equals. */
export function findWorst(findings: readonly Finding[]): Verdict | undefined {
  const rank = (f: Finding) => (severity[f.outcome] ?? 0) * 1e9 + (f.result?.retryAfter ?? 0);
  return findings
    .filter((f): f is Verdict => f.result !== undefined && severity[f.outcome] !== undefined)
    .sort((a, b) => rank(b) - rank(a))[0];
}
