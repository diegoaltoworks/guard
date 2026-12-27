/** Makes, looks up and uses up the grant that a caller holds. */
import { randomUUID } from 'node:crypto';
import type { StoragePort } from '../ports/storage.js';
import type { Call } from './call.js';
import { readId } from './keys.js';
import type { Keys, Proof } from './keys.js';
import { buildChallengeSettings } from './strategy/settings.js';
import type { Grant, Strategy } from './types.js';

export function createGrants({
  storage,
  keys,
}: {
  readonly storage: StoragePort;
  readonly keys: Keys;
}) {
  const readGrantKey = (held: unknown) => {
    const id = readId(held);
    return id === undefined ? undefined : keys.grant(id);
  };
  return {
    /** For a request that was allowed without a challenge. It can't stand in for a passed one. */
    async create(call: Call, strategy: Strategy): Promise<Grant> {
      const id = `${randomUUID()}.${randomUUID()}`;
      const key = keys.grant(id);
      if (!key) throw new Error('This grant has no key'); // an id made here always has one
      const ttlMs = buildChallengeSettings(strategy).validForMs;
      await storage.createGrant({ key, intentHash: keys.intent(call, 'allowed'), ttlMs });
      return { id };
    },
    /** Whether it proves that a challenge was passed. */
    async isActive(call: Call, strategy: Strategy, held: unknown): Promise<boolean> {
      const key = readGrantKey(held);
      const age = key ? await storage.grantAge({ key, intentHash: keys.intent(call) }) : null;
      // Each strategy applies its own validFor, so a lax one can't unlock a strict one.
      return age !== null && age < buildChallengeSettings(strategy).validForMs;
    },
    /** True for exactly one call, however many arrive together. */
    async use(
      call: Call,
      strategy: Strategy,
      { held, accept }: { readonly held: unknown; readonly accept: readonly Proof[] },
    ): Promise<boolean> {
      const key = readGrantKey(held);
      if (!key) return false;
      const maxAgeMs = buildChallengeSettings(strategy).validForMs;
      for (const proof of accept)
        if (await storage.redeemGrant({ key, intentHash: keys.intent(call, proof), maxAgeMs }))
          return true;
      return false;
    },
  };
}
export type Grants = ReturnType<typeof createGrants>;
