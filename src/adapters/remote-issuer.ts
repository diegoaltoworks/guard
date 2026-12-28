import { createPoster } from './shared/post.js';
import type { Remote } from './shared/post.js';
import { isRecord } from '../shared/typed.js';
import type { ChallengePort } from '../ports/challenge.js';

export interface RemoteIssuerOptions extends Remote {}

/**
 * An issuer in another service. It holds the secret, and makes, sends and checks the codes:
 *
 *   POST {url}/issue   { id, resource, subject, action, metadata, signals, expiresInMs }  -> 2xx { "sent": true | false }
 *   POST {url}/verify  { id, resource, subject, action, metadata, signals, answer }       -> 2xx { "verified": true | false }
 *
 * Anything else counts as a failure, and a failure never allows anything.
 */
export function remoteIssuer({ ...options }: RemoteIssuerOptions): ChallengePort {
  const post = createPoster({ ...options, name: 'The issuer' });
  /** One yes or no, by name. */
  const ask = async (path: 'issue' | 'verify', body: unknown, name: 'sent' | 'verified') => {
    const said = await post({ path, body });
    const yes = isRecord(said) ? said[name] : undefined;
    if (typeof yes !== 'boolean') throw new Error(`The issuer did not answer { ${name}: boolean }`);
    return yes;
  };
  return {
    issue: ({ challenge, signals, expiresInMs }) =>
      ask('issue', { ...challenge, signals, expiresInMs }, 'sent'),
    verify: ({ challenge, signals, answer }) =>
      ask('verify', { ...challenge, signals, answer }, 'verified'),
  };
}
