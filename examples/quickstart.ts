/** Runs with no services: npm run example */
import { createGuard } from '@diegoaltoworks/guard';
import type { Intent } from '@diegoaltoworks/guard';
import { memoryStorage } from '@diegoaltoworks/guard/memory';
import { localIssuer } from '@diegoaltoworks/guard/local-issuer';

let inbox = '';

const guard = createGuard({
  storage: memoryStorage(),
  secret: 'replace-with-32-random-characters!!',
  strategies: {
    changeEmail: {
      level: 'sensitive',
      limits: [{ per: 'device', max: 5, window: '1h' }],
      challenge: {
        by: localIssuer({
          secret: 'replace-with-32-other-characters!!!',
          send: async ({ code }) => {
            inbox = code;
            return true;
          },
        }),
      },
    },
  },
});

const intent: Intent<'changeEmail'> = {
  resource: 'account',
  subject: 'user-42',
  action: 'changeEmail',
  metadata: { newEmail: 'new@example.com' },
};
const signals = { device: 'device-1' };

const asked = await guard.request({ intent, signals });
console.log('request', asked);
if (!asked.challenge) throw new Error('It should have asked for a code');
const { challenge } = asked; // the caller sends this back, with the answer

console.log(
  'respond',
  await guard.respond({ intent, signals, challenge: { ...challenge, answer: 'wrong' } }),
);
const answered = await guard.respond({
  intent,
  signals,
  challenge: { ...challenge, answer: inbox },
});
console.log('respond', answered);
const { grant } = answered; // pass this to the service that acts

console.log('redeem ', await guard.redeem({ intent, signals, grant }));
console.log('redeem ', await guard.redeem({ intent, signals, grant }));
