/** Looks up and uses up the grant that a caller holds. */
import type { StoragePort } from '../ports/storage.js';
import type { Call } from './call.js';
import { readId } from './keys.js';
import type { Keys } from './keys.js';
import { buildChallengeSettings } from './strategy/settings.js';
import type { Strategy } from './types.js';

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
    async isActive(call: Call, strategy: Strategy, held: unknown): Promise<boolean> {
      const key = readGrantKey(held);
      const age = key ? await storage.grantAge({ key, intentHash: keys.intent(call) }) : null;
      // Each strategy applies its own validFor, so a lax one can't unlock a strict one.
      return age !== null && age < buildChallengeSettings(strategy).validForMs;
    },
    /** True for exactly one call, however many arrive together. */
    async use(call: Call, strategy: Strategy, held: unknown): Promise<boolean> {
      const key = readGrantKey(held);
      if (!key) return false;
      const maxAgeMs = buildChallengeSettings(strategy).validForMs;
      return storage.redeemGrant({ key, intentHash: keys.intent(call), maxAgeMs });
    },
  };
}
export type Grants = ReturnType<typeof createGrants>;
