/** What each call takes. */
import type { Asker, Intent } from './intent.js';
import type { ActionName } from './registry.js';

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
 * What `respond` gives for a right answer, and `redeem` uses up. With `grants: 'always'`, `request` gives one too. Its id is new, and is not the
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
  /** From the allowed result. Leave it out if there was none: the guard knows whether one is needed. */
  readonly grant?: Grant | undefined;
}
export interface RunArgs<A extends string = ActionName, T = unknown> extends CallArgs<A> {
  /** With an `answer`, it is checked. Without one, this is a request. */
  readonly challenge?: (ChallengeToAnswer & { readonly answer?: string | undefined }) | undefined;
  /** What to do once it is allowed: any read, change or delete. It runs at most once for each call. */
  readonly act: () => T | Promise<T>;
}
