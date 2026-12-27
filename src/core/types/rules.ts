import type { Per } from './registry.js';
import type { Escalation, Limits, Mode } from './strategy.js';

/** What both kinds of strategy have. Not exported from the package. */
export interface Rules {
  /** Default "enforce". */
  readonly mode?: Mode | undefined;
  readonly limits: Limits;
  /**
   * When an allowed call comes with a grant, and `redeem` asks for one.
   *  - challenged: after a challenge. The default.
   *  - always: after every allowed `request` too. Use it when another service performs the action,
   *    so that `redeem` proves that the guard allowed this one.
   */
  readonly grants?: 'challenged' | 'always' | undefined;
  /** Ladder per signal name, e.g. { device: { steps: ['challenge', 'block 1h', 'ban'] } }. */
  readonly escalation?: { readonly [P in Per]?: Escalation | undefined } | undefined;
}
