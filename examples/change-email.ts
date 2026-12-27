/** Changing an account's email: prove it's you, queue it once, apply it at a safe rate. */
import { randomUUID } from 'node:crypto';
import { OpenFeature } from '@openfeature/server-sdk';
import { Redis } from 'ioredis';
import { createGuard } from '@diegoaltoworks/guard';
import type { AnsweredChallenge, Intent, Signals } from '@diegoaltoworks/guard';
import { openFeatureStrategies } from '@diegoaltoworks/guard/flags';
import { localIssuer } from '@diegoaltoworks/guard/local-issuer';
import { fromIoredis, redisStorage } from '@diegoaltoworks/guard/redis';
import { env } from './env.js';

interface Account {
  id: string;
  email: string;
}
interface EmailChange {
  id: string;
  accountId: string;
  newEmail: string;
}
/** Built once for each request. See `callerFrom` in server.ts. */
interface Caller {
  session: string; // your own login: the guard never sees it
  signals: Signals;
}
declare function accountFor(by: { session: string }): Promise<Account | null>;
declare function accountById(by: { id: string }): Promise<Account | null>;
declare function sendEmail(mail: { to: string; text: string }): Promise<void>;
/** Must do nothing if this change has already been applied. */
declare function applyOnce(change: EmailChange): Promise<void>;
declare const queue: {
  add(change: EmailChange): Promise<void>;
  retry(what: { change: EmailChange; inSeconds: number }): Promise<void>;
};

const guard = createGuard({
  storage: redisStorage({ run: fromIoredis({ client: new Redis(env('REDIS_URL')) }) }),
  secret: env('GUARD_SECRET'),
  challenges: {
    emailCode: localIssuer({
      secret: env('CODE_SECRET'),
      send: async ({ code, challenge }) => {
        if (challenge.action !== 'changeEmail')
          throw new Error('Only an email change asks for a code');
        const account = await accountById({ id: challenge.subject });
        if (!account) return false;
        // The address on file. Sent to the new one, the code would prove nothing about the owner.
        await sendEmail({
          to: account.email,
          text: `Use ${code} to change your email to ${challenge.metadata.newEmail}. Not you? Ignore this.`,
        });
        return true;
      },
    }),
  },
  // Safe defaults. The flags guard.changeEmail and guard.applyEmail can change any of this live.
  strategies: openFeatureStrategies({
    defaults: {
      changeEmail: {
        level: 'sensitive',
        limits: [
          { per: 'device', max: 5, window: '1h', onHit: 'escalate' },
          { per: 'ip', max: 30, window: '1h', onHit: 'wait' },
        ],
        escalation: { device: { steps: ['wait 5m', 'block 24h'] } },
        challenge: { by: 'emailCode', validFor: '3m' },
      },
      applyEmail: {
        level: 'open',
        limits: [{ per: 'action', max: 100, window: '1h', onHit: 'wait' }],
      },
    },
    client: OpenFeature.getClient(),
  }),
});

/** Called twice: first without a challenge, then with the one from the first result, and its answer. */
export async function changeEmail({
  caller,
  newEmail,
  challenge,
}: {
  caller: Caller;
  newEmail: string;
  challenge?: AnsweredChallenge;
}) {
  const account = await accountFor({ session: caller.session }); // your own permission check
  if (!account) return { allowed: false as const };

  const intent: Intent<'changeEmail'> = {
    resource: 'account',
    subject: account.id,
    action: 'changeEmail',
    metadata: { newEmail }, // a code approves this exact address
  };
  const { signals } = caller;
  const result = challenge
    ? await guard.respond({ intent, signals, challenge })
    : await guard.request({ intent, signals });
  if (!result.allowed) return result; // the client keeps result.challenge, to send back with its answer

  await queue.add({ id: randomUUID(), accountId: account.id, newEmail });
  return { allowed: true as const };
}

/** The queue worker. */
export async function applyEmail(change: EmailChange) {
  const result = await guard.request({
    intent: { resource: 'emailChange', subject: change.id, action: 'applyEmail' },
  });
  if (!result.allowed) return queue.retry({ change, inSeconds: result.retryAfter ?? 300 });
  await applyOnce(change);
}
