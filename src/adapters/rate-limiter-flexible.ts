import { isRecord } from '../shared/typed.js';
import type { LimiterPort } from '../ports/limiter.js';

/** The part of a rate-limiter-flexible limiter this adapter uses. */
export interface FlexibleLimiter {
  // eslint-disable-next-line no-restricted-syntax -- somebody else's
  consume(key: string, points?: number): Promise<{ msBeforeNext: number }>;
}

/** Read each time, because a limiter's points can be changed while it runs. */
function describeLimiter(limiter: object): string | undefined {
  if (!isRecord(limiter) || typeof limiter['keyPrefix'] !== 'string') return undefined;
  const { keyPrefix, points, duration, blockDuration } = limiter;
  return JSON.stringify([limiter.constructor.name, keyPrefix, points, duration, blockDuration]);
}

/**
 * Use any single rate-limiter-flexible limiter as a limit.
 * RateLimiterUnion is not supported: list several limits instead.
 */
export function fromRateLimiterFlexible({
  limiter,
}: {
  readonly limiter: FlexibleLimiter;
}): LimiterPort {
  return {
    get id() {
      return describeLimiter(limiter);
    },
    async count({ key }) {
      try {
        await limiter.consume(key);
        return { ok: true, retryMs: 0 };
      } catch (rejection) {
        // It rejects with a result when over the limit, and with an Error when the store fails.
        const ms = isRecord(rejection) ? rejection['msBeforeNext'] : undefined;
        if (rejection instanceof Error || typeof ms !== 'number') throw rejection;
        return { ok: false, retryMs: ms };
      }
    },
  };
}
