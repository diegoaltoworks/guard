/** What each call gives back. */
import type { ChallengeToAnswer, Grant } from './calls.js';

export interface Allowed {
  readonly allowed: true;
  /** To pass to `redeem`. There if a challenge was passed, or always with `grants: 'always'`. */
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
