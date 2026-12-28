/**
 * What has already been done for a challenge, so that an answer that has to wait can be sent again
 * and none of it is done twice. Kept as grants under keys of their own, which nobody can redeem.
 */
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { StoragePort } from '../ports/storage.js';
import type { Call } from './call.js';
import type { Keys } from './keys.js';
import { takePlace } from './place.js';

/** After this, whoever has the turn is taken to have stopped half way. */
const TURN_MS = 5_000;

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

    /** Runs `work` while no other answer to this challenge does, on any server. */
    async inTurn<T>(id: string, work: () => Promise<T>): Promise<T> {
      const member = randomUUID();
      const turn = { at: at(id), name: 'turn', member, windowMs: TURN_MS, max: 1 };
      while ((await takePlace(storage, turn)).state !== 'ok') await sleep(20 + Math.random() * 30);
      try {
        return await work();
      } finally {
        // It ends by itself if this fails, and must not hide what `work` answered.
        await storage.uncount({ key: at(id)('turn'), member }).catch(() => undefined);
      }
    },

    /**
     * Counts in an outside limiter, unless that was done for this challenge already. Noted only when
     * there was room, so a full limiter is asked again. If a server stops before it has noted it,
     * one challenge can count twice, but it never goes uncounted.
     */
    async countOnce<T extends { readonly outcome: string }>(
      { id, name, ttlMs }: { readonly id: string; readonly name: string; readonly ttlMs: number },
      { count, counted }: { readonly count: () => Promise<T>; readonly counted: T },
    ): Promise<T> {
      const receipt = buildReceipt(id, `limiter:${name}`, 'counted');
      if (await has(receipt)) return counted;
      const found = await count();
      if (found.outcome === 'passed') await storage.createGrant({ ...receipt, ttlMs });
      return found;
    },
  };
}
export type Receipts = ReturnType<typeof createReceipts>;
