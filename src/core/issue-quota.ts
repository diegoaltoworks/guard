/**
 * How many challenges may be sent for one subject. Each device and each ip has a share, and one
 * that has passed before has a share of its own, outside the total.
 *
 * It uses the same rolling windows as limits do, on keys of its own, with no ladder: a full
 * window means "not now", and never a penalty.
 */
import { randomUUID } from 'node:crypto';
import type { StoragePort } from '../ports/storage.js';
import { findSources } from './call.js';
import type { Call } from './call.js';
import type { Keys } from './keys.js';
import { buildChallengeSettings } from './strategy/settings.js';
import type { Per, Strategy } from './types.js';

/** How long a source is remembered for passing a challenge. */
const KNOWN_MS = 90 * 24 * 60 * 60 * 1000;

/** `[signal, value]`, or empty for everyone. */
type Source = readonly [] | readonly [signal: Per, value: string];
const EVERYONE: Source = [];

export interface Place {
  /** Set if there was no room, so nothing was counted. */
  readonly full?: { readonly signal: Per | undefined; readonly retryMs: number } | undefined;
  /** Gives the place back, because nothing was sent. */
  readonly release: () => Promise<unknown>;
}

export function createIssueQuota({
  storage,
  keys,
}: {
  readonly storage: StoragePort;
  readonly keys: Keys;
}) {
  /** Takes one place in a source's window, and says whether that source has passed before. */
  async function countIssueFrom(
    source: Source,
    {
      call,
      member,
      max,
      windowMs,
    }: {
      readonly call: Call;
      readonly member: string;
      readonly max: number;
      readonly windowMs: number;
    },
  ) {
    const at = (suffix: string) => keys.issues(call, source, suffix);
    const judgement = await storage.judge({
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
      windows: [{ key: at('issues'), member, windowMs, max, onHit: 'wait', protectMs: 0 }],
      ladder: [],
      burst: 0,
      burstMs: 1,
      persist: 0,
      persistMs: 1,
      memoryMs: 1,
    });
    return {
      signal: source[0],
      isFull: judgement.state !== 'ok',
      retryMs: judgement.retryMs,
      // The storage reports whether the `protect` key is set. Here, that key says "known".
      isKnown: judgement.protected,
    };
  }

  return {
    async take(call: Call, strategy: Strategy): Promise<Place> {
      const {
        issueMax,
        issuePerSource,
        issueWindowMs: windowMs,
      } = buildChallengeSettings(strategy);
      const member = randomUUID();
      const sources = findSources(call);
      const release = () =>
        Promise.all(
          [EVERYONE, ...sources].map((source) =>
            storage.uncount({ key: keys.issues(call, source, 'issues'), member }),
          ),
        );

      const share = { call, member, max: issuePerSource, windowMs };
      const shares = await Promise.all(sources.map((source) => countIssueFrom(source, share)));
      const longest = shares.filter((s) => s.isFull).sort((a, b) => b.retryMs - a.retryMs)[0];
      const needsTotal = !longest && !shares.some((s) => s.isKnown);
      const total = needsTotal
        ? await countIssueFrom(EVERYONE, { ...share, max: issueMax })
        : undefined;

      const full = longest ?? (total?.isFull ? total : undefined);
      if (full) await release();
      return { full, release };
    },

    /** Remembers whoever passed, so that nobody else can use up their challenges. */
    remember: (call: Call) =>
      Promise.all(
        findSources(call).map((source) =>
          storage.put({ key: keys.issues(call, source, 'known'), ttlMs: KNOWN_MS }),
        ),
      ),
  };
}
export type IssueQuota = ReturnType<typeof createIssueQuota>;
