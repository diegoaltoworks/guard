import { createHmac, timingSafeEqual } from 'node:crypto';
import { isSecret } from '../shared/typed.js';
import type { Signals } from '../core/types.js';
import type { ChallengePort, IssuedChallenge } from '../ports/challenge.js';

export interface LocalIssuerOptions {
  /** At least 32 characters. */
  secret: string;
  /**
   * Look up who owns `challenge.subject`, then send them the code, here or through a remote service. Answer false if
   * there is nobody to send it to. Throw if sending fails.
   */
  send: (message: {
    readonly code: string;
    readonly challenge: IssuedChallenge;
    readonly signals: Readonly<Signals>;
  }) => Promise<boolean>;
  /** 6 to 10. Default 6. */
  digits?: number;
}

/** A numeric code, made and checked in this process. It is derived from the challenge id, so it is never stored. */
export function localIssuer({ secret, send, digits = 6 }: LocalIssuerOptions): ChallengePort {
  if (!isSecret(secret)) throw new Error('secret must be at least 32 characters');
  if (!Number.isInteger(digits) || digits < 6 || digits > 10)
    throw new Error('digits must be from 6 to 10');
  const buildCode = (id: string) => {
    const bytes = createHmac('sha256', secret).update(`local-issuer:${id}`).digest();
    return String(bytes.readUIntBE(0, 6) % 10 ** digits).padStart(digits, '0');
  };
  return {
    issue: ({ challenge, signals }) => send({ code: buildCode(challenge.id), challenge, signals }),
    async verify({ challenge: { id }, answer }) {
      const expected = Buffer.from(buildCode(id));
      const given = Buffer.from(answer.replace(/\s/g, ''));
      return given.length === expected.length && timingSafeEqual(given, expected);
    },
  };
}
