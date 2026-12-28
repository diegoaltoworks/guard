import type { Judgement, StoragePort } from '../ports/storage.js';

/**
 * Takes a place in a rolling window that belongs to no signal. There is no ladder, so a full window
 * means "not now", and never a penalty. `protected` says whether the flag at `at('known')` is set.
 */
export const takePlace = (
  storage: StoragePort,
  {
    at,
    name,
    member,
    windowMs,
    max,
  }: {
    /** The key for a suffix. All of them share their {braced} part. */
    readonly at: (suffix: string) => string;
    /** The suffix of the window itself. */
    readonly name: string;
    readonly member: string;
    readonly windowMs: number;
    readonly max: number;
  },
): Promise<Judgement> =>
  storage.judge({
    mode: 'request',
    keys: {
      ban: at('ban'),
      block: at('block'),
      protect: at('known'),
      strikes: at('strikes'),
      wait: at('wait'),
      challenge: at('challenge'),
      ignored: at('ignored'),
      persisted: at('persisted'),
    },
    windows: [{ key: at(name), member, windowMs, max, onHit: 'wait', protectMs: 0 }],
    ladder: [],
    burst: 0,
    burstMs: 1,
    persist: 0,
    persistMs: 1,
    memoryMs: 1,
  });
