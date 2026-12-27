/** The other half of client.ts: one endpoint for one guarded action. */
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createGuard } from '@diegoaltoworks/guard';
import type { Intent, Result, Signals } from '@diegoaltoworks/guard';
import { jsonLogger } from '@diegoaltoworks/guard/loggers';
import { memoryStorage } from '@diegoaltoworks/guard/memory';
import { localIssuer } from '@diegoaltoworks/guard/local-issuer';

const guard = createGuard({
  storage: memoryStorage(),
  secret: 'replace-with-32-random-characters!!',
  logger: jsonLogger(),
  strategies: {
    changeEmail: {
      level: 'sensitive',
      limits: [
        { per: 'device', max: 5, window: '10m' },
        { per: 'ip', max: 20, window: '10m' }, // also covers callers with no cookie
      ],
      challenge: {
        by: localIssuer({
          secret: 'replace-with-32-other-characters!!!',
          // yours: send it to the address on file, never the new one. False if there is no such account.
          send: async ({ code, challenge }) => {
            if (challenge.action !== 'changeEmail') throw new Error('unexpected action');
            console.log(
              `to the current email of account ${challenge.subject}: use ${code} to change it to ${challenge.metadata.newEmail}`,
            );
            return true;
          },
        }),
      },
    },
  },
});

/** The only place that knows how a guard's answer looks over HTTP. */
export function toHttp(result: Result) {
  const status = result.allowed
    ? 200
    : result.challenge
      ? 202
      : result.retryAfter !== undefined
        ? 429
        : 403;
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'cache-control': 'no-store',
  };
  if (result.retryAfter !== undefined) headers['retry-after'] = String(result.retryAfter);
  return { status, headers, body: JSON.stringify(result) };
}

const sign = (id: string) =>
  createHmac('sha256', 'replace-with-32-more-characters!!!!').update(id).digest('base64url');

/**
 * Everything about who is asking, worked out in one place. Every endpoint uses this, so every
 * call to the guard sees the same facts.
 */
export function callerFrom(req: IncomingMessage) {
  const [, id = '', mac = ''] =
    /(?:^|; )device=([\w-]+)\.([\w-]+)/.exec(req.headers.cookie ?? '') ?? [];
  const known =
    id !== '' &&
    mac.length === sign(id).length &&
    timingSafeEqual(Buffer.from(mac), Buffer.from(sign(id)));
  const device = known ? id : randomUUID();
  const signals: Signals = {
    device, // a first visit gets an id straight away, so nobody is refused for being new
    ip: req.socket.remoteAddress, // behind a proxy, read the header that your own proxy sets
    userAgent: req.headers['user-agent'],
    hostname: req.headers.host,
    client: 'web', // yours: say which app this server is for. Don't let the caller choose
    channel: 'online',
  };
  return {
    signals,
    cookie: known
      ? undefined
      : `device=${device}.${sign(device)}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax`,
  };
}

interface SentChallenge {
  id: string;
  answer?: string | undefined;
}

/** Everything happens here, so there is nobody to pass a grant to, and nothing to redeem. */
async function changeEmail({
  signals,
  accountId,
  newEmail,
  challenge,
}: {
  signals: Signals;
  accountId: string;
  newEmail: string;
  challenge: SentChallenge | undefined;
}): Promise<Result> {
  const intent: Intent<'changeEmail'> = {
    resource: 'account',
    subject: accountId,
    action: 'changeEmail',
    metadata: { newEmail },
  };
  const result =
    challenge?.answer !== undefined
      ? await guard.respond({
          intent,
          signals,
          challenge: { id: challenge.id, answer: challenge.answer },
        })
      : await guard.request({ intent, signals, challenge });
  if (!result.allowed) return result; // the client keeps result.challenge, to send back with its answer

  console.log(`account ${accountId} now uses ${newEmail}`); // yours: the write
  return { allowed: true };
}

/** What the client sent back, if it is a challenge at all. */
function challengeFrom(sent: unknown): SentChallenge | undefined {
  if (typeof sent !== 'object' || sent === null || !('id' in sent) || typeof sent.id !== 'string')
    return undefined;
  return {
    id: sent.id,
    answer: 'answer' in sent && typeof sent.answer === 'string' ? sent.answer : undefined,
  };
}

async function answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    let raw = '';
    for await (const chunk of req) {
      raw += String(chunk);
      if (raw.length > 10_000) return void res.writeHead(413).end();
    }
    // yours: check first that this person is logged in to this account
    const [, accountId] = /^\/accounts\/(\w+)\/email$/.exec(req.url ?? '') ?? [];
    const sent: unknown = JSON.parse(raw || '{}');
    const { newEmail, challenge }: Partial<Record<'newEmail' | 'challenge', unknown>> =
      typeof sent === 'object' && sent !== null ? sent : {};
    if (req.method !== 'POST' || !accountId || typeof newEmail !== 'string')
      return void res.writeHead(400).end();
    const caller = callerFrom(req);
    if (caller.cookie) res.setHeader('set-cookie', caller.cookie);
    const result = await changeEmail({
      signals: caller.signals,
      accountId,
      newEmail,
      challenge: challengeFrom(challenge),
    });
    const { status, headers, body } = toHttp(result);
    res.writeHead(status, headers).end(body);
  } catch {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
}

export const server = createServer((req, res) => void answer(req, res));

if (process.argv[1]?.endsWith('server.js'))
  server.listen(3000, () => console.log('http://localhost:3000'));
