/**
 * What has already been done for a challenge, so that an answer that has to wait can be sent again
 * and none of it is done twice. Kept as grants under keys of their own, which nobody can redeem.
 */
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { LimiterPort } from '../ports/limiter.js';
import type { StoragePort } from '../ports/storage.js';
import type { Call } from './call.js';
import type { Keys } from './keys.js';
import { takePlace } from './place.js';

/** Not renewed for this long, whoever has the turn is taken to have stopped half way. */
const TURN_MS = 5_000;
const RENEW_MS = 1_000;

/**
 * Renews until it is stopped, or the turn is lost, or `forMs` has passed: work that never ends must
 * not be renewed for ever. Stopping waits for a renewal that is on its way.
 */
function keepRenewing(renew: () => Promise<boolean>, forMs: number): () => Promise<void> {
  const until = performance.now() + forMs;
  let renewing: Promise<void> | undefined;
  const timer = setInterval(() => {
    renewing ??= renew()
      .then(
        (isHeld) => {
          if (!isHeld || performance.now() > until) clearInterval(timer);
        },
        // Storage may be back before the turn has run out.
        () => {},
      )
      .finally(() => (renewing = undefined));
  }, RENEW_MS);
  // The work keeps the process alive, not this.
  timer.unref();
  return async () => {
    clearInterval(timer);
    await renewing;
  };
}

export function createReceipts({
  storage,
  keys,
}: {
  readonly storage: StoragePort;
  readonly keys: Keys;
}) {
  const buildReceipt = (id: string, what: string, proves: string) => ({
    key: keys.receipt(id, what),
    intentHash: proves,
  });
  const has = async (receipt: { readonly key: string; readonly intentHash: string }) =>
    (await storage.grantAge(receipt)) !== null;

  const buildRight = (call: Call, id: string, answer: string) =>
    buildReceipt(id, 'right', keys.answer(call, id, answer));

  const at = (id: string) => (suffix: string) => keys.receipt(id, suffix);

  return {
    /**
     * One of the `max` guesses that a challenge has in all, taken before anything is compared, so
     * answers that arrive together can't exceed them. Undefined if none is left.
     */
    async takeGuess(id: string, { max, ttlMs }: { readonly max: number; readonly ttlMs: number }) {
      const member = randomUUID();
      const place = { at: at(id), name: 'guesses', member, windowMs: ttlMs, max };
      if ((await takePlace(storage, place)).state !== 'ok') return undefined;
      return { giveBack: () => storage.uncount({ key: at(id)('guesses'), member }) };
    },
    /** Whether this very answer was found to be right before, for the same intent. */
    isRight: (call: Call, id: string, answer: string) => has(buildRight(call, id, answer)),
    rememberRight: (call: Call, id: string, answer: string, ttlMs: number) =>
      storage.createGrant({ ...buildRight(call, id, answer), ttlMs }),

    /**
     * Runs `work` while no other answer to this challenge is dealt with, on any server. The turn is
     * renewed for as long as the work takes. Undefined, and nothing is done, if the challenge ends
     * first or nobody waits for the answer any more.
     */
    async inTurn<T>(
      id: string,
      { ttlMs, isOver }: { readonly ttlMs: number; readonly isOver: () => boolean },
      work: () => Promise<T>,
    ): Promise<T | undefined> {
      const member = randomUUID();
      const turn = { at: at(id), name: 'turn', member, windowMs: TURN_MS, max: 1 };
      const take = async () => (await takePlace(storage, turn)).state === 'ok';
      const isOpen = async () =>
        !isOver() && (await storage.challengeIntent({ key: keys.challenge(id) })) !== null;

      // Looked at first, so an id that was made up leaves nothing in storage.
      if (!(await isOpen())) return undefined;
      while (!(await take())) {
        await sleep(20 + Math.random() * 30);
        if (!(await isOpen())) return undefined;
      }
      const stopRenewing = keepRenewing(take, ttlMs);
      try {
        return await work();
      } finally {
        // A renewal that arrives after the turn is given up would take it again.
        await stopRenewing();
        // It ends by itself if this fails, and must not hide what `work` answered.
        await storage.uncount({ key: at(id)('turn'), member }).catch(() => undefined);
      }
    },

    /**
     * Counts in an outside limiter, unless that was done for this challenge already. Only for
     * whoever has the turn. Noted only when there was room, so a full limiter is asked again. If a
     * server stops before it has noted it, one challenge can count twice, but it never goes uncounted.
     */
    async countOnce(
      id: string,
      {
        what,
        ttlMs,
        count,
      }: {
        readonly what: string;
        readonly ttlMs: number;
        readonly count: () => ReturnType<LimiterPort['count']>;
      },
    ): ReturnType<LimiterPort['count']> {
      const receipt = buildReceipt(id, `limiter:${what}`, 'counted');
      if (await has(receipt)) return { ok: true, retryMs: 0 };
      const found = await count();
      if (found.ok) await storage.createGrant({ ...receipt, ttlMs });
      return found;
    },
  };
}
export type Receipts = ReturnType<typeof createReceipts>;
