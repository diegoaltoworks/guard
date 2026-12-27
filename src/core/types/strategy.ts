/** The rules for one action. */
import type { ChallengePort } from '../../ports/challenge.js';
import type { LimiterPort } from '../../ports/limiter.js';
import type { ChallengeName, LimiterName, Per } from './registry.js';

export type DurationText = `${number}${'ms' | 's' | 'm' | 'h' | 'd'}`;
/** "30s", "10m", "1h", "7d", or a number of milliseconds. */
export type Duration = number | DurationText;

/**
 * What happens when a limit is hit:
 *  - wait: refuse until the window has room. No lasting consequence.
 *  - escalate: move whoever it counts one step up its escalation ladder.
 *  - protect: don't refuse, but demand a challenge from everyone for it.
 *    Use it for a subject, such as an account, so it stays available to its owner.
 */
export type OnHit = 'wait' | 'escalate' | 'protect';

/** So many, in so long. */
export interface Rate {
  readonly max: number;
  /** Rolling window. */
  readonly window: Duration;
}
interface Counted<P extends Per = Per> extends Rate {
  /** Who or what to count. If it is missing from a call, the guard refuses. */
  readonly per: P;
  readonly limiter?: never;
}
interface Protects {
  readonly onHit: 'protect';
  /** How long protection lasts. Default: the window. */
  readonly protectFor?: Duration | undefined;
}
interface Refuses {
  /** Default "wait". */
  readonly onHit?: 'wait' | 'escalate' | undefined;
  readonly protectFor?: undefined;
}
/** Counts every request. */
type AttemptLimit = Counted & { readonly count?: 'attempts' | undefined } & (Refuses | Protects);
/** Counts only different subjects, so counting them per subject would always give one. */
type DistinctLimit = Counted<Exclude<Per, 'subject'>> & { readonly count: 'distinct' } & (
    Refuses | Protects
  );
/** Counts wrong answers to `respond`, plus what you pass to `guard.reportFailure`. It must escalate or protect. */
type FailureLimit = Counted & { readonly count: 'failures' } & (
    { readonly onHit: 'escalate'; readonly protectFor?: undefined } | Protects
  );

export type BuiltInLimit = AttemptLimit | DistinctLimit | FailureLimit;

/** Counting done by another library, e.g. rate-limiter-flexible. */
export interface ExternalLimit {
  readonly per: Per;
  /** A name refers to the guard's `limiters`. Holds its own max and window. */
  readonly limiter: LimiterPort | LimiterName;
  /** Default "wait". */
  readonly onHit?: 'wait' | 'escalate' | undefined;
  readonly count?: never;
  readonly max?: never;
  readonly window?: never;
  readonly protectFor?: never;
}

export type Limit = BuiltInLimit | ExternalLimit;
/** At least one. */
export type Limits = readonly [Limit, ...Limit[]];

export type EscalationStep =
  'challenge' | 'ban' | `wait ${DurationText}` | `block ${DurationText}` | `ban ${DurationText}`;

/** A number, over the usual window, or your own window. */
export type Allowance = number | Rate;

export interface Escalation {
  /** Taken in order, one per strike. The last one repeats. */
  readonly steps: readonly [EscalationStep, ...EscalationStep[]];
  /**
   * Requests that ignore a wait or challenge before the subject jumps straight to its
   * first block or ban. Default 20 in a minute. 0 turns it off.
   */
  readonly burst?: Allowance | undefined;
  /**
   * Requests that ignore a challenge before the next step. Default 50 in an hour.
   * 0 turns it off. Waiting never counts, only requests.
   */
  readonly persist?: Allowance | undefined;
  /** How long strikes, and an unanswered challenge, are remembered. Default "24h". */
  readonly forgetAfter?: Duration | undefined;
  /** Share strikes with other strategies that also set this. Default false. */
  readonly shared?: boolean | undefined;
}

export interface Issues extends Rate {
  /**
   * How many of `max` one device, or one ip, may use. Default half, rounded up. One that has
   * passed a challenge for this subject before has this many to itself, whatever others use.
   */
  readonly perSource?: number | undefined;
}

export interface Challenge {
  /** Issues the challenge and verifies the answer. A name refers to the guard's `challenges`. */
  readonly by: ChallengePort | ChallengeName;
  /**
   * Reply the same way, at the same speed, whether or not there was anyone to send it to.
   * Without it, being challenged reveals that the caller's details were right.
   * Default: true for open strategies, false for sensitive ones.
   */
  readonly discreet?: boolean | undefined;
  /** How long there is to answer. Default "5m". */
  readonly expires?: Duration | undefined;
  /** Answers allowed before the challenge dies. Default 5. */
  readonly maxTries?: number | undefined;
  /** Challenges that may be sent out for one subject. Default 5 per "1h". */
  readonly issues?: Issues | undefined;
  /** How long a passed challenge counts for this strategy. Default "10m". */
  readonly validFor?: Duration | undefined;
}

/**
 * enforce: apply the rules. The default.
 * observe: work out and report what would have happened, and grant everything.
 * off: grant everything, and check nothing.
 * closed: refuse everything.
 */
export type Mode = 'enforce' | 'observe' | 'off' | 'closed';

export interface Rules {
  /** Default "enforce". */
  readonly mode?: Mode | undefined;
  readonly limits: Limits;
  /** Ladder per signal name, e.g. { device: { steps: ['challenge', 'block 1h', 'ban'] } }. */
  readonly escalation?: { readonly [P in Per]?: Escalation | undefined } | undefined;
}
/** Allowed once bans, blocks and limits are clear. */
export interface OpenStrategy extends Rules {
  readonly level: 'open';
  /** Needed only if an escalation step or "protect" can ask for a challenge. */
  readonly challenge?: Challenge | undefined;
  /** Result when storage is down. Default "denied". */
  readonly onStorageError?: 'denied' | 'allowed' | undefined;
}
/** Also needs a grant, which is earned by passing a challenge. */
export interface SensitiveStrategy extends Rules {
  readonly level: 'sensitive';
  /** How to earn a grant. */
  readonly challenge: Challenge;
  /** Always refuses when storage is down. */
  readonly onStorageError?: 'denied' | undefined;
}
export type Strategy = OpenStrategy | SensitiveStrategy;
