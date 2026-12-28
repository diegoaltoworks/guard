/** What makes a guard, and what it can do. */
import type { BansPort } from '../../ports/bans.js';
import type { ChallengePort } from '../../ports/challenge.js';
import type { EventsPort } from '../../ports/events.js';
import type { LimiterPort } from '../../ports/limiter.js';
import type { LoggerPort } from '../../ports/logger.js';
import type { MetricsPort } from '../../ports/metrics.js';
import type { StoragePort } from '../../ports/storage.js';
import type { StrategiesPort } from '../../ports/strategies.js';
import type { RedeemArgs, RequestArgs, RespondArgs, RunArgs } from './calls.js';
import type { Asker, Intent } from './intent.js';
import type { StrategySource } from './live-strategy.js';
import type { ActionName, ChallengeName, LimiterName, Per } from './registry.js';
import type { Result, RunResult } from './result.js';
import type { Duration } from './strategy.js';

interface Settings {
  readonly storage: StoragePort;
  /** At least 32 characters. Used to hash identifiers before storage. */
  readonly secret: string;
  /** Challenge ports that a strategy can name in `by`, so strategies can be plain JSON. */
  readonly challenges?: { readonly [N in ChallengeName]: ChallengePort };
  /** Limiter ports that a limit can name in `limiter`. */
  readonly limiters?: { readonly [N in LimiterName]: LimiterPort };
  readonly metrics?: MetricsPort;
  readonly logger?: LoggerPort;
  /** Receives every raw event, for alerts or anything the other two don't cover. */
  readonly onEvent?: EventsPort | readonly EventsPort[];
  /** Extra durable ban check, e.g. your database. */
  readonly isBanned?: BansPort;
  /** Keeps background work alive, such as a send, on serverless platforms, e.g. `waitUntil`. */
  readonly background?: (what: { readonly work: Promise<void> }) => void;
  readonly prefix?: string;
  /**
   * How long one call may take in all: rules, storage, limiters and issuing. After that it answers
   * as if storage were down, and `ban` and the like reject. Default: no limit.
   * Work that has started is not undone, so a code can still be sent. `act` in `run` is not included.
   */
  readonly timeoutMs?: number | undefined;
}

export interface GuardOptions<A extends ActionName = ActionName> extends Settings {
  /**
   * The rules for each action, by its name. Any field, or a whole strategy, can be a function
   * of the intent.
   */
  readonly strategies: { readonly [K in A]: StrategySource<K> };
}
export interface LiveGuardOptions<A extends ActionName = ActionName> extends Settings {
  /** A port that supplies the rules. */
  readonly strategies: StrategiesPort<A>;
}

export interface Guard<A extends ActionName = ActionName> {
  request(args: RequestArgs<A>): Promise<Result>;
  respond(args: RespondArgs<A>): Promise<Result>;
  /**
   * Use up the grant that `respond` gave, just before acting. When a grant is needed, exactly one call gets
   * `allowed`; after that the caller must be challenged again. A grant that is sent must be good, needed or not.
   * With none, it says whether one was needed: only `grants: 'always'` proves that an open action was requested.
   * Issues nothing and counts nothing.
   */
  redeem(args: RedeemArgs<A>): Promise<Result>;
  /**
   * A shortcut: the three calls above in one, for when the action happens right here: request, or respond if
   * there is an answer, then redeem, then `act`. Gives back what `act`
   * returned, as `result`. The caller still has to keep the challenge and send it back.
   * If `act` throws, so does this, and the grant is already used.
   */
  run<T>(args: RunArgs<A, T>): Promise<RunResult<T>>;
  /**
   * Tell the guard about a failure only you can see: it allowed the request, then your own
   * check failed, e.g. a wrong password. Failed `respond` calls are counted for you.
   * Never throws on storage errors.
   */
  reportFailure(args: Asker & { readonly intent: Intent<A> }): Promise<void>;
  /**
   * `signal` is a name from `signals`, or "subject" (as "account:user-42"),
   * or "action". No duration means until `unban`.
   */
  ban(who: {
    readonly signal: Per;
    readonly value: string;
    readonly duration?: Duration | undefined;
  }): Promise<void>;
  unban(who: { readonly signal: Per; readonly value: string }): Promise<void>;
  block(who: {
    readonly signal: Per;
    readonly value: string;
    readonly duration: Duration;
  }): Promise<void>;
  unblock(who: { readonly signal: Per; readonly value: string }): Promise<void>;
}
