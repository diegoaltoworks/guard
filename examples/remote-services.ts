/**
 * Codes with a remote service, in two ways. In both, the remote service looks the address up.
 *
 * Local issuer, remote delivery: `localIssuer` makes and checks the code, the service only sends it.
 * Remote issuer: the service makes, sends and checks the code. The guard uses `remoteIssuer`.
 *
 * The step numbers match the drawings in
 * docs/guides/local-issuer-remote-delivery.md and docs/guides/remote-issuer.md
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, RequestListener } from 'node:http';
import type { IssuedChallenge } from '@diegoaltoworks/guard';
import { localIssuer } from '@diegoaltoworks/guard/local-issuer';
import type { LocalIssuerOptions } from '@diegoaltoworks/guard/local-issuer';

type Json = Readonly<Record<string, unknown>>;
const isJson = (value: unknown): value is Json => typeof value === 'object' && value !== null;

export interface Messages {
  /** From the service's own records. Undefined if this subject has no such way to be reached. */
  readonly addressOf: (who: {
    readonly resource: string;
    readonly subject: string;
    readonly by: string;
  }) => Promise<string | undefined>;
  /** Resolves once the provider has accepted the message, and rejects if it has not. */
  readonly sendMessage: (message: {
    readonly by: string;
    readonly to: string;
    readonly text: string;
  }) => Promise<void>;
}

/** Sends one code. False if there is nobody to send it to. */
async function deliver(
  { addressOf, sendMessage }: Messages,
  { resource, subject, action, metadata }: Json,
  code: string,
) {
  if (typeof resource !== 'string' || typeof subject !== 'string')
    throw new Error('No resource or subject');
  const details = isJson(metadata) ? metadata : {};
  const by = typeof details['sendBy'] === 'string' ? details['sendBy'] : 'email'; // the user's choice, if they made one
  const to = await addressOf({ resource, subject, by });
  if (!to) return false;
  const purpose =
    action === 'changeEmail'
      ? `change your email to ${String(details['newEmail'])}`
      : `approve "${String(action)}"`;
  await sendMessage({
    by,
    to,
    text: `Use ${code} to ${purpose}. If this wasn't you, don't share it.`,
  });
  return true;
}

/** Local issuer, remote delivery, step 4. In the app that runs the guard: the `send` for `localIssuer`. It passes on the resource, the subject and the code. */
export const remoteDelivery =
  ({
    url,
    token,
    timeoutMs = 5_000,
  }: {
    readonly url: string;
    readonly token: string;
    readonly timeoutMs?: number;
  }): LocalIssuerOptions['send'] =>
  async ({ code, challenge: { resource, subject, action, metadata } }) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ resource, subject, action, metadata, code }),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const reply: unknown = response.ok ? await response.json() : undefined;
    if (!isJson(reply) || typeof reply['sent'] !== 'boolean')
      throw new Error(`The delivery service answered ${response.status}`);
    return reply['sent'];
  };

/** Local issuer, remote delivery, steps 5 to 7. The delivery service: one endpoint, and nothing to store. */
export const deliveryService = ({ token, ...messages }: Messages & { readonly token: string }) =>
  serve(token, {
    '/send': async (body) => {
      if (typeof body['code'] !== 'string') throw new Error('No code');
      return { sent: await deliver(messages, body, body['code']) };
    },
  });

/** Remote issuer. The code secret lives here, and the guard never has it. */
export const issuerService = ({
  token,
  secret,
  ...messages
}: Messages & { readonly token: string; readonly secret: string }) => {
  const codes = localIssuer({
    secret,
    send: ({ code, challenge }) => deliver(messages, { ...challenge }, code),
  });
  const read = (body: Json) => {
    if (typeof body['id'] !== 'string') throw new Error('No id');
    // `remoteIssuer` sends every field of the challenge, and only the guard has the token.
    return { challenge: body as unknown as IssuedChallenge, signals: {} };
  };
  return serve(token, {
    // steps 3 to 6
    '/issue': async (body) => ({
      sent: await codes.issue({ ...read(body), expiresInMs: Number(body['expiresInMs']) }),
    }),
    // steps 11 and 12
    '/verify': async (body) => ({
      verified: await codes.verify({ ...read(body), answer: String(body['answer']) }),
    }),
  });
};

/** Only the guard may call. Anything that goes wrong is an error, never a "no". */
function serve(
  token: string,
  routes: Readonly<Record<string, (body: Json) => Promise<Json>>>,
): RequestListener {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  const expected = digest(`Bearer ${token}`);
  const handle = async (req: IncomingMessage): Promise<readonly [status: number, body: Json]> => {
    if (!timingSafeEqual(digest(req.headers.authorization ?? ''), expected)) return [401, {}];
    const route = req.method === 'POST' ? routes[req.url ?? ''] : undefined;
    if (!route) return [404, {}];
    let raw = '';
    for await (const chunk of req) {
      raw += String(chunk);
      if (raw.length > 10_000) return [413, {}];
    }
    const body: unknown = JSON.parse(raw);
    return isJson(body) ? [200, await route(body)] : [400, {}];
  };
  return (req, res) =>
    void handle(req)
      .catch(() => [500, {}] as const)
      .then(([status, body]) => {
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      });
}
