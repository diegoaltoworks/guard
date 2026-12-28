import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { isSecret } from '../shared/typed.js';
import type { Signals } from '../core/types.js';
import type { ChallengePort, IssuedChallenge } from '../ports/challenge.js';

/** Your table, e.g. challenge_codes(id primary key, code_hash, expires_at). */
export interface CodeStore {
  save(row: {
    readonly id: string;
    readonly codeHash: string;
    readonly expiresAt: Date;
  }): Promise<void>;
  /** Undefined or null if there is no such row. */
  find(row: {
    readonly id: string;
  }): Promise<{ codeHash: string; expiresAt: Date } | null | undefined>;
  /** Called once the challenge has been passed. */
  remove(row: { readonly id: string }): Promise<void>;
}

export interface StoredCodeOptions {
  store: CodeStore;
  /** At least 32 characters. Codes are stored as a keyed hash. */
  secret: string;
  /**
   * Look up who owns `challenge.subject`, then email or text them the code. Answer false if
   * there is nobody to send it to. Throw if sending fails.
   */
  send: (message: {
    readonly code: string;
    readonly challenge: IssuedChallenge;
    readonly signals: Readonly<Signals>;
  }) => Promise<boolean>;
  /** Default: 6 random digits. */
  generate?: () => string;
}

/** Codes kept in your own database. Clear out expired rows on a schedule. */
export function storedCode({
  store,
  secret,
  send,
  generate = generateDigits,
}: StoredCodeOptions): ChallengePort {
  if (!isSecret(secret)) throw new Error('secret must be at least 32 characters');
  const hash = (id: string, code: string) =>
    createHmac('sha256', secret)
      .update(JSON.stringify(['stored-code', id, code]))
      .digest('hex');
  return {
    async issue({ challenge, signals, expiresInMs }) {
      const code = generate();
      const expiresAt = new Date(Date.now() + expiresInMs);
      // Save first, so a code can never arrive before it works.
      await store.save({ id: challenge.id, codeHash: hash(challenge.id, code), expiresAt });
      return send({ code, challenge, signals });
    },
    async verify({ challenge: { id }, answer }) {
      const row = await store.find({ id });
      if (!row || row.expiresAt.getTime() <= Date.now()) return false;
      const given = Buffer.from(hash(id, answer.trim()));
      const expected = Buffer.from(row.codeHash);
      return given.length === expected.length && timingSafeEqual(given, expected);
    },
    // Not in `verify`: a right answer may have to wait, and is then sent again.
    forget: ({ challenge: { id } }) => store.remove({ id }),
  };
}

const generateDigits = () => String(randomInt(0, 1_000_000)).padStart(6, '0');
