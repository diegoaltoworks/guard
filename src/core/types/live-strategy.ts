/** Rules that are worked out for each intent. */
import type { ChallengePort } from '../../ports/challenge.js';
import type { LimiterPort } from '../../ports/limiter.js';
import type { From } from './intent.js';
import type { ActionName } from './registry.js';
import type { Rules } from './rules.js';
import type { Challenge, OpenStrategy, SensitiveStrategy, Strategy } from './strategy.js';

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
