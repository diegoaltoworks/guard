import type { Mode, Per, Status } from '../core/types.js';

/**
 * EVENTS PORT: receives everything the guard does. Use it for logs, metrics and alerts.
 *
 * Each call to the guard emits:
 *  - one event per gate it reaches, with `step` set
 *  - exactly one final event, with `step` unset. Count these to count calls.
 *
 * After a `timeout`, gates that were still at work can report later than the final event.
 */
export type EventsPort = (what: { readonly event: GuardEvent }) => void | Promise<void>;

export type GuardedCall = 'request' | 'respond' | 'redeem' | 'report_failure';
export type AdminCall = 'ban' | 'unban' | 'block' | 'unblock';
export type Call = GuardedCall | AdminCall;

/** The gate an event came from. */
export type Step =
  | 'strategy'
  | 'signal'
  | 'limiter'
  | 'grant'
  | 'challenge'
  | 'issue'
  | 'verify'
  | 'failure'
  | 'strike';

/** `allowed` is a final result. `passed` is one gate. `done` is a ban, block or report that was recorded. */
export type Outcome =
  | 'allowed'
  | 'passed'
  | 'done'
  | 'challenged'
  | 'limited'
  | 'blocked'
  | 'banned'
  | 'failed'
  | 'skipped'
  | 'error';

/** The specific cause. A fixed list, so it is safe as a metric label. */
export type Detail =
  | 'window_full'
  | 'external_limit'
  | 'wait_started'
  | 'wait_active'
  | 'challenge_started'
  | 'challenge_active'
  | 'block_started'
  | 'block_active'
  | 'ban_started'
  | 'ban_active'
  | 'burst'
  | 'protect_started'
  | 'protected'
  | 'failure_recorded'
  | 'signal_missing'
  | 'grant_active'
  | 'grant_issued'
  | 'no_grant'
  | 'grant_redeemed'
  | 'challenge_issued'
  | 'challenge_pending'
  | 'decoy_issued'
  | 'issue_limit'
  | 'issue_error'
  | 'answer_correct'
  | 'answer_wrong'
  | 'answer_exhausted'
  | 'answer_missing'
  | 'intent_changed'
  | 'verify_error'
  | 'no_recipient'
  | 'mode_off'
  | 'mode_closed'
  | 'mode_observe'
  | 'grant_not_needed'
  | 'strategy_error'
  | 'storage_error'
  | 'timeout';

interface AnyEvent {
  /** With `observe`, the outcome is what would have happened, and `status` is what did. */
  readonly mode: Mode;
  readonly outcome: Outcome;
  readonly detail?: Detail | undefined;
  readonly durationMs: number;
  /** From your storage, limiter or challenge code. May hold sensitive text. */
  readonly error?: unknown;
}
interface CallEvent extends AnyEvent {
  /** The name of the action. */
  readonly action: string;
  /** The kind of thing acted on, e.g. "account". */
  readonly resource: string;
  readonly call: GuardedCall;
  /** What tripped it. A name, never a value. */
  readonly signal?: Per | undefined;
  /** Passed beside the intent, to join events to your own logs. Not for metrics. */
  readonly correlationId?: string | undefined;
}

/** One gate of a call. */
export interface StepEvent extends CallEvent {
  readonly step: Step;
  readonly status?: undefined;
}
/** The final outcome of a call. */
export interface FinalEvent extends CallEvent {
  readonly step?: undefined;
  /** What the caller was told. Absent for `report_failure`. */
  readonly status?: Status | undefined;
}
/** A ban or block set by hand. */
export interface AdminEvent extends AnyEvent {
  readonly action: 'admin';
  readonly call: AdminCall;
  readonly signal: Per;
  readonly resource?: undefined;
  readonly step?: undefined;
  readonly status?: undefined;
  readonly correlationId?: undefined;
}

/**
 * Internal detail. Never return it to the caller.
 * Holds names only: no IPs, subjects, metadata, ids or codes.
 */
export type GuardEvent = StepEvent | FinalEvent | AdminEvent;
