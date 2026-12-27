import type { Per } from './registry.js';
import type { Escalation, Limits, Mode } from './strategy.js';

/** What both kinds of strategy have. Not exported from the package. */
export interface Rules {
  /** Default "enforce". */
  readonly mode?: Mode | undefined;
  readonly limits: Limits;
  /** Ladder per signal name, e.g. { device: { steps: ['challenge', 'block 1h', 'ban'] } }. */
  readonly escalation?: { readonly [P in Per]?: Escalation | undefined } | undefined;
}
