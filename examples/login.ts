/** A login with limits for each source, and a challenge when an account has too many failures. */
import { Redis } from 'ioredis';
import { createGuard } from '@diegoaltoworks/guard';
import type { AnsweredChallenge, Intent, Signals } from '@diegoaltoworks/guard';
import { localIssuer } from '@diegoaltoworks/guard/local-issuer';
import { fromIoredis, redisStorage } from '@diegoaltoworks/guard/redis';
import { env } from './env.js';

interface User {
  id: string;
  email: string;
}
/** Must take the same time whether or not the account exists. */
declare function checkPassword(by: { username: string; password: string }): Promise<User | null>;
declare function sendEmail(mail: { to: string; text: string }): Promise<void>;

const guard = createGuard({
  storage: redisStorage({ run: fromIoredis({ client: new Redis(env('REDIS_URL')) }) }),
  secret: env('GUARD_SECRET'),
  strategies: {
    login: {
      level: 'open',
      limits: [
        // One source, many accounts
        { per: 'ip', count: 'distinct', max: 30, window: '1h', onHit: 'escalate' },
        // One source, many wrong passwords: a wait that grows
        { per: 'ip', count: 'failures', max: 10, window: '15m', onHit: 'escalate' },
        // Many sources, one account: ask for a code
        {
          per: 'subject',
          count: 'failures',
          max: 5,
          window: '15m',
          onHit: 'protect',
          protectFor: '1h',
        },
        // Many sources, many accounts
        {
          per: 'action',
          count: 'failures',
          max: 1000,
          window: '5m',
          onHit: 'protect',
          protectFor: '15m',
        },
      ],
      escalation: { ip: { steps: ['wait 30s', 'wait 5m', 'block 1h'] } },
      challenge: {
        by: localIssuer({
          secret: env('CODE_SECRET'),
          // Only a correct password gets a code sent. The reply is the same either way.
          send: async ({ code, challenge }) => {
            if (challenge.action !== 'login') return false;
            const user = await checkPassword({
              username: challenge.subject,
              password: challenge.metadata.password,
            });
            if (!user) return false;
            await sendEmail({ to: user.email, text: `Your login code is ${code}` });
            return true;
          },
        }),
      },
    },
  },
});

/** Pass `challenge` back, with its answer, when the user has typed a code. */
export async function login({
  signals,
  username,
  password,
  challenge,
}: {
  signals: Signals;
  username: string;
  password: string;
  challenge?: AnsweredChallenge;
}) {
  const account = username.trim().toLowerCase();
  const intent: Intent<'login'> = {
    resource: 'account',
    subject: account,
    action: 'login',
    metadata: { password }, // hashed with your secret, never stored or logged
  };
  const result = challenge
    ? await guard.respond({ intent, signals, challenge })
    : await guard.request({ intent, signals });
  if (!result.allowed) return result;

  const user = await checkPassword({ username: account, password });
  if (!user) {
    await guard.reportFailure({ intent, signals });
    return { allowed: false as const }; // the same for a wrong name or password
  }
  return { ...result, user };
}
