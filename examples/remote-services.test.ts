/** Both services over HTTP, with one guard that uses the two of them. Run: npm run check:examples */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { RequestListener } from 'node:http';
import { after, beforeEach, describe, it } from 'node:test';
import { createGuard } from '@diegoaltoworks/guard';
import type { GuardEvent, Intent } from '@diegoaltoworks/guard';
import { memoryStorage } from '@diegoaltoworks/guard/memory';
import { localIssuer } from '@diegoaltoworks/guard/local-issuer';
import { remoteIssuer } from '@diegoaltoworks/guard/remote-issuer';
import { deliveryService, remoteDelivery, issuerService } from './remote-services.js';

const secret = 'only-for-tests-only-for-tests-only-for-tests';
const token = 'only-the-guard-has-this';
const inbox: { by: string; to: string; text: string }[] = [];
let down = false;
const onFile: Record<string, Record<string, string>> = {
  ana: { email: 'ana@example.com', sms: '+440000' },
};
const messages = {
  addressOf: async ({ subject, by }: { subject: string; by: string }) => onFile[subject]?.[by],
  sendMessage: async (message: { by: string; to: string; text: string }) => {
    if (down) throw new Error('down');
    inbox.push(message);
  },
};
beforeEach(() => {
  inbox.length = 0;
  down = false;
});

async function listen(handler: RequestListener) {
  const server = createServer(handler);
  after(() => server.close());
  return new Promise<string>((done) =>
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      done(`http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`);
    }),
  );
}
const delivery = await listen(deliveryService({ token, ...messages }));
const codes = await listen(issuerService({ token, secret: `${secret}-of-its-own`, ...messages }));

function start(withToken = token) {
  const events: GuardEvent[] = [];
  const limits = [{ per: 'ip', max: 99, window: '1m' }] as const;
  const guard = createGuard({
    storage: memoryStorage(),
    secret,
    onEvent: ({ event }) => {
      events.push(event);
    },
    strategies: {
      changeEmail: {
        level: 'sensitive',
        limits,
        challenge: {
          by: localIssuer({
            secret,
            send: remoteDelivery({ url: `${delivery}/send`, token: withToken }),
          }),
        },
      },
      lookup: {
        level: 'sensitive',
        limits,
        challenge: {
          by: remoteIssuer({
            url: codes,
            headers: () => ({ authorization: `Bearer ${withToken}` }),
          }),
        },
      },
    },
  });
  return { guard, last: () => events.at(-1)?.detail };
}
const intents: Record<string, (subject: string) => Intent<'changeEmail' | 'lookup'>> = {
  'local issuer, remote delivery': (subject) => ({
    resource: 'account',
    subject,
    action: 'changeEmail',
    metadata: { newEmail: 'new@example.com' },
  }),
  'remote issuer': (subject) => ({
    resource: 'order',
    subject,
    action: 'lookup',
    metadata: { postcode: 'AB1 2CD' },
  }),
};
const signals = { ip: '1' };

for (const [name, intentFor] of Object.entries(intents)) {
  describe(name, () => {
    it('sends to the address on file, and the code works once', async () => {
      const { guard } = start();
      const intent = intentFor('ana');
      const { challenge } = await guard.request({ intent, signals });
      assert.ok(challenge);
      assert.equal(inbox[0]?.to, 'ana@example.com');
      const code = /\d{6}/.exec(inbox[0].text)?.[0] ?? '';
      const wrong = code === '000000' ? '000001' : '000000';
      assert.equal(
        (await guard.respond({ intent, signals, challenge: { ...challenge, answer: wrong } }))
          .allowed,
        false,
      );
      assert.equal(
        (await guard.respond({ intent, signals, challenge: { ...challenge, answer: code } }))
          .allowed,
        true,
      );
      assert.equal(
        (await guard.respond({ intent, signals, challenge: { ...challenge, answer: code } }))
          .allowed,
        false,
      );
    });

    it('refuses when there is nobody to ask, when sending fails, and without the token', async () => {
      const { guard, last } = start();
      assert.deepEqual(await guard.request({ intent: intentFor('nobody'), signals }), {
        allowed: false,
      });
      assert.equal(last(), 'no_recipient');
      down = true;
      assert.deepEqual(await guard.request({ intent: intentFor('ana'), signals }), {
        allowed: false,
      });
      assert.equal(last(), 'issue_error');
      down = false;
      const stranger = start('wrong');
      assert.deepEqual(await stranger.guard.request({ intent: intentFor('ana'), signals }), {
        allowed: false,
      });
      assert.equal(stranger.last(), 'issue_error');
      assert.equal(inbox.length, 0);
    });
  });
}

it('lets the user choose how, from what is on file, and ties the code to that choice', async () => {
  const { guard, last } = start();
  const by = (sendBy: 'sms' | 'whatsapp'): Intent<'changeEmail'> => ({
    resource: 'account',
    subject: 'ana',
    action: 'changeEmail',
    metadata: { newEmail: 'new@example.com', sendBy },
  });
  const { challenge } = await guard.request({ intent: by('sms'), signals });
  assert.ok(challenge);
  assert.deepEqual([inbox[0]?.by, inbox[0]?.to], ['sms', '+440000']);
  const answer = /\d{6}/.exec(inbox[0]?.text ?? '')?.[0] ?? '';
  assert.equal(
    (await guard.respond({ intent: by('whatsapp'), signals, challenge: { ...challenge, answer } }))
      .allowed,
    false,
  );
  assert.equal(last(), 'intent_changed');
  assert.deepEqual(
    await guard.request({ intent: by('whatsapp'), signals }),
    { allowed: false },
    'not on file',
  );
  assert.equal(last(), 'no_recipient');
});
