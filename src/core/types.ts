import type { ChallengePort } from '../ports/challenge.js';
import type { LimiterPort } from '../ports/limiter.js';

/*
 * REGISTRY: say once what your system has, and it is checked everywhere.
 *
 *   declare module '@diegoaltoworks/guard' {
 *     interface Actions {
 *       withdraw: { resource: 'account'; metadata: { amount: number } };
 *     }
 *     interface Signals { partner?: string | undefined }
 *     interface Challenges { emailCode: true }
 *     interface Limiters { global: true }
 *   }
 */

/** Your actions, each with its resource and its metadata. Until you add one, any name is allowed. */
export interface Actions {}
/** The names you give to challenge ports. Until you add one, any name is allowed. */
export interface Challenges {}
/** The names you give to limiter ports. Until you add one, any name is allowed. */
export interface Limiters {}

/**
 * Who is asking, and from where. Every fact the guard counts by lives here, and nowhere else.
 * Collect them in one place in your server and pass the same object to every call.
 */
export interface Signals {
  /** An id you issued to this device, e.g. in a signed cookie. */
  device?: string | undefined;
  /** The caller's address, as seen by a proxy you trust. */
  ip?: string | undefined;
  /** The User-Agent header. Easy to change, so never enough alone. */
  userAgent?: string | undefined;
  /** The host name the request came in on, e.g. "www.example.com". */
  hostname?: string | undefined;
  /** Which of your apps is calling, e.g. "web" or "ios". */
  client?: string | undefined;
  /** How it reached you, e.g. "online", "call-centre" or a partner's name. */
  channel?: string | undefined;
}

type NameIn<Registry> = [keyof Registry] extends [never] ? string : Extract<keyof Registry, string>;
export type ActionName = NameIn<Actions>;
export type ChallengeName = NameIn<Challenges>;
export type LimiterName = NameIn<Limiters>;

/**
 * What can be counted: a signal, "ipAgent" for an ip and userAgent together, "subject" for the
 * thing itself, or "action" for everyone.
 */
export type Per = Extract<keyof Signals, string> | 'ipAgent' | 'subject' | 'action';

/** Plain JSON. Anything else, such as a Date or undefined, can't be hashed faithfully. */
export type Json =
  string | number | boolean | null | readonly Json[] | { readonly [key: string]: Json };
/** The particulars of one action, such as an amount. */
export type Metadata = Readonly<Record<string, Json>>;
/** T, with anything that isn't plain JSON made impossible to supply. */
export type Plain<T> = T extends string | number | boolean | null
  ? T
  : T extends
        | ((...args: never[]) => unknown)
        | Date
        | RegExp
        | Error
        | ReadonlyMap<unknown, unknown>
        | ReadonlySet<unknown>
        | Promise<unknown>
        | bigint
        | symbol
        | undefined
    ? never
    : { readonly [K in keyof T]: Plain<Exclude<T[K], undefined>> };

interface AnyIntent {
  /** Which one, e.g. an account's id. */
  readonly subject: string;
}

interface ActionPart<A, Resource> {
  /**
   * The kind of thing the subject is, e.g. "account", "order" or "payment". A classifier,
   * not an identifier: letters, digits, `-` and `_`. Also a metric label.
   */
  readonly resource: Resource;
  /** What is being done, e.g. "change". Picks the strategy. A metric label, so use fixed names, never ids. */
  readonly action: A;
}
interface MetadataPart<M> {
  /**
   * The particulars that must not change, e.g. an amount. Hashed, never stored, so a
   * challenge passed with one set is useless for any other. Leave out what varies by
   * itself, such as the time.
   */
  readonly metadata: M;
}

export type ResourceOf<A extends string> = A extends keyof Actions
  ? Actions[A] extends { resource: infer R extends string }
    ? R
    : string
  : string;
/** What you declared for this action. No metadata, if you declared none. */
export type MetadataOf<A extends string> = A extends keyof Actions
  ? Actions[A] extends { metadata: infer M }
    ? Plain<M>
    : Readonly<Record<string, never>>
  : Metadata;

/**
 * One thing somebody wants to do, and nothing else: exactly what gets hashed. For an action in `Actions`, the resource and metadata are
 * exactly what you declared.
 */
export type Intent<A extends string = ActionName> = A extends keyof Actions
  ? AnyIntent &
      ActionPart<A, ResourceOf<A>> &
      (Actions[A] extends { metadata: infer M }
        ? MetadataPart<Plain<M>>
        : Partial<MetadataPart<undefined>>)
  : AnyIntent & ActionPart<A, string> & Partial<MetadataPart<Metadata | undefined>>;

/** Who is asking, and how to trace it. Passed beside the intent, because none of it is part of what is approved. */
export interface Asker {
  /**
   * Who is asking, and from where. Not hashed, because these can change between calls: a phone
   * moves from wifi to mobile. Pass every one that a limit or an escalation names.
   */
  readonly signals?: Readonly<Signals> | undefined;
  /** Passed through to events, e.g. a trace or request id. */
  readonly correlationId?: string | undefined;
}

/** What a function in a strategy is given. */
export interface From<A extends string = ActionName> {
  readonly intent: Readonly<Intent<A>>;
  readonly signals: Readonly<Signals>;
}

/** A challenge to answer. The guard makes the id, and it has nothing to do with a login session. */
export interface ChallengeToAnswer {
  readonly id: string;
}
/** The same challenge, sent back with what the person answered: `{ ...challenge, answer }`. */
export interface AnsweredChallenge extends ChallengeToAnswer {
  /** Such as the code they typed. Passed to the challenge port. */
  readonly answer: string;
}

/**
 * What `respond` gives for a right answer, and `redeem` uses up. Its id is new, and is not the
 * challenge's. Whoever holds it can act once, so keep it between your own services.
 */
export interface Grant {
  readonly id: string;
}

/** What every call takes. The intent stays whole, so nothing in it can clash with anything beside it. */
interface CallArgs<A extends string> extends Asker {
  readonly intent: Intent<A>;
}
export interface RequestArgs<A extends string = ActionName> extends CallArgs<A> {
  /** From an earlier result. With the same intent, the challenge is not issued again. */
  readonly challenge?: ChallengeToAnswer | undefined;
  /** One you still hold for this intent. With it, there is no second challenge. */
  readonly grant?: Grant | undefined;
}
export interface RespondArgs<A extends string = ActionName> extends CallArgs<A> {
  readonly challenge: AnsweredChallenge;
}
export interface RedeemArgs<A extends string = ActionName> extends CallArgs<A> {
  /** Whatever `respond` gave you. Leave it out if there was none: the guard knows whether one is needed. */
  readonly grant?: Grant | undefined;
}
export interface RunArgs<A extends string = ActionName, T = unknown> extends CallArgs<A> {
  /** With an `answer`, it is checked. Without one, this is a request. */
  readonly challenge?: (ChallengeToAnswer & { readonly answer?: string | undefined }) | undefined;
  /** What to do once it is allowed: any read, change or delete. It runs at most once for each call. */
  readonly act: () => T | Promise<T>;
}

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

interface Rules {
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

/** Something settled later: a promise, or a function that works it out for one intent. */
type Later<T, A extends string> = Promise<T> | ((from: From<A>) => T | Promise<T>);
/**
 * A value, a promise of one, or a function that works it out for one intent. A promise is
 * settled once and then fixed. A function runs on every call.
 */
export type Resolvable<T, A extends string = ActionName> = T | Later<T, A>;

type Fields<T, A extends string> = T extends
  ChallengePort | LimiterPort | string | number | boolean | undefined
  ? T
  : { readonly [K in keyof T]: Resolvable<Fields<T[K], A>, A> };

/** Its level depends on the intent. It may turn out sensitive, so it needs a challenge. */
type EitherStrategy<A extends string> = Fields<Rules, A> & {
  readonly level: Resolvable<Strategy['level'], A>;
  readonly challenge: Resolvable<Fields<Challenge, A>, A>;
  readonly onStorageError?:
    Resolvable<'denied' | undefined, A> | Later<'denied' | 'allowed' | undefined, A>;
};
/** A strategy in which any field, at any depth, can be worked out for each intent. */
export type LiveStrategy<A extends string = ActionName> =
  Fields<OpenStrategy, A> | Fields<SensitiveStrategy, A> | EitherStrategy<A>;
/** A strategy, or anything that leads to one. */
export type StrategySource<A extends string = ActionName> = Resolvable<
  Strategy | LiveStrategy<A>,
  A
>;

export interface Allowed {
  readonly allowed: true;
  /** To pass to `redeem`. Only there if a challenge was passed. */
  readonly grant?: Grant | undefined;
  readonly challenge?: undefined;
  readonly retryAfter?: undefined;
}
interface Refused {
  readonly allowed: false;
  readonly grant?: undefined;
}
/** Not yet. Give the caller `challenge`, to send back as `{ ...challenge, answer }`. */
export interface Challenged extends Refused {
  readonly challenge: ChallengeToAnswer;
  readonly retryAfter?: undefined;
}
/** Try again in `retryAfter` seconds. */
export interface Wait extends Refused {
  readonly challenge?: undefined;
  readonly retryAfter: number;
}
/** Nothing to do next. Don't try again. */
export interface Stop extends Refused {
  readonly challenge?: undefined;
  readonly retryAfter?: undefined;
}

/**
 * Allowed, or not. When not, `challenge` or `retryAfter` says what to do next, and with
 * neither the answer is no. Deliberately vague: the specific cause only goes to `onEvent`.
 */
export type Result = Allowed | Challenged | Wait | Stop;
/** From `run`. `result` is what `act` gave back, and is only there if it was allowed and `act` ran. */
export type RunResult<T = unknown> =
  | ((Challenged | Wait | Stop) & { readonly result?: undefined })
  | (Allowed & { readonly grant?: undefined; readonly result: T });
/** `allowed` as text, for events and metric labels. */
export type Status = 'allowed' | 'denied';
