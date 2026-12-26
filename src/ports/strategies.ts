import type { ActionName, From, StrategySource } from '../core/types.js';

/**
 * STRATEGIES PORT: where the rules come from. Use it to change them without a deployment.
 *
 * It is asked on every guard call, so answer from memory and refresh in the background.
 * If it throws, or gives something invalid, the guard uses the last good strategy
 * for that action, then `defaults`, and otherwise refuses.
 */
export interface StrategiesPort<A extends ActionName = ActionName> {
  /** `intent.action` says which. The rest is there for gradual rollouts, e.g. by device. */
  get(from: From<A>): StrategySource<A>;
  /** Used until the first good one. Checked at startup. */
  readonly defaults?: { readonly [K in A]: StrategySource<K> };
  /**
   * Set this when `get` answers differently for different intents. After a failure the guard
   * then goes straight to `defaults`, so rules meant for one person never reach another.
   */
  readonly varies?: boolean;
}
