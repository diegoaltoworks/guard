/** Each challenge, through a real guard. Run: npm run check:examples */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, it } from 'node:test';
import { createGuard } from '@diegoaltoworks/guard';
import type { ChallengePort } from '@diegoaltoworks/guard';
import { memoryStorage } from '@diegoaltoworks/guard/memory';
import {
  approval,
  authenticator,
  messageIssuer,
  pickedBy,
  remoteProvider,
  remoteApi,
} from './own-challenge.js';
import type { FindOwner, Owner } from './own-challenge.js';

const secret = 'only-for-tests-only-for-tests-only-for-tests';
const people = new Map<string, Owner>([
  ['ana', { id: 'ana', email: 'ana@example.com', phone: '+440000' }],
  ['bo', { id: 'bo' }],
]);
const findOwner: FindOwner = async ({ subject }) => people.get(subject);

function start(by: ChallengePort, subject = 'ana') {
  const guard = createGuard({
    storage: memoryStorage(),
    secret,
    strategies: {
      changeEmail: {
        level: 'sensitive',
        limits: [{ per: 'ip', max: 99, window: '1m' }],
        challenge: { by },
      },
    },
  });
  const who = {
    intent: {
      resource: 'account',
      subject,
      action: 'changeEmail',
      metadata: { newEmail: 'new@example.com' },
    },
    signals: { ip: '1' },
  } as const;
  const ask = async () => (await guard.request(who)).challenge;
  /** What any challenge must do: refuse the wrong answer, and let the right one act once. */
  const proves = async (right: () => string, wrong = 'wrong') => {
    const challenge = await ask();
    assert.ok(challenge, 'it asks');
    assert.equal(
      (await guard.respond({ ...who, challenge: { ...challenge, answer: wrong } })).allowed,
      false,
    );
    const { grant } = await guard.respond({ ...who, challenge: { ...challenge, answer: right() } });
    assert.ok(grant);
    assert.equal((await guard.redeem({ ...who, grant })).allowed, true);
    assert.equal((await guard.redeem({ ...who, grant })).allowed, false);
  };
  return { guard, who, ask, proves };
}

const inbox: { by: string; to: string; text: string }[] = [];
const email = messageIssuer({
  secret,
  findOwner,
  sendMessage: async (message) => {
    inbox.push(message);
  },
});
const lastCode = () => /\d{6}/.exec(inbox.at(-1)?.text ?? '')?.[0] ?? '';

it('sent code: uses the address on file, and says what it is for', async () => {
  await start(email).proves(lastCode);
  assert.equal(inbox.at(-1)?.to, 'ana@example.com');
  assert.match(inbox.at(-1)?.text ?? '', /new@example\.com/);
  assert.equal(await start(email, 'bo').ask(), undefined, 'nobody to ask');
  const down = messageIssuer({
    secret,
    findOwner,
    sendMessage: async () => {
      throw new Error('down');
    },
  });
  assert.equal(await start(down).ask(), undefined, 'could not send');
});

const codes = new Map<string, string>();
const sms = remoteProvider({
  findOwner,
  provider: {
    start: async ({ reference }) => {
      codes.set(reference, '2468');
    },
    check: async ({ reference, code }) => codes.get(reference) === code,
  },
});
it('sms provider: a code only works for the challenge it was sent for', async () => {
  await start(sms).proves(() => '2468');
  assert.equal(await start(sms, 'bo').ask(), undefined);
});

it('remoteApi: uses its answers, and never takes an error for a yes', async () => {
  let status = 200;
  const server = createServer((req, res) => {
    let text = '';
    req.on('data', (part) => {
      text += String(part);
    });
    req.on('end', () => {
      const body = JSON.parse(text) as Record<string, unknown>;
      const good =
        req.url === '/verifications' ? 'sent' : body['code'] === '1357' ? 'approved' : 'pending';
      res.writeHead(body['user'] === 'bo' ? 404 : status).end(JSON.stringify({ status: good }));
    });
  });
  after(() => server.close());
  const port = await new Promise<number>((done) =>
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      done(typeof address === 'object' && address ? address.port : 0);
    }),
  );
  const by = remoteApi({ url: `http://127.0.0.1:${String(port)}`, token: async () => 'token' });
  await start(by).proves(() => '1357');
  assert.equal(await start(by, 'bo').ask(), undefined);
  const { guard, who, ask } = start(by);
  const challenge = await ask();
  assert.ok(challenge);
  status = 500;
  assert.equal(
    (await guard.respond({ ...who, challenge: { ...challenge, answer: '1357' } })).allowed,
    false,
  );
});

const used = new Map<string, number>();
const app = authenticator({
  findOwner,
  secretOf: async ({ id }) => (id === 'ana' ? 'shared' : undefined),
  matchStep: ({ code }) => (/^step \d+$/.test(code) ? Number(code.slice(5)) : undefined),
  useStep: async ({ owner, step }) =>
    step > (used.get(owner) ?? 0) && Boolean(used.set(owner, step)),
});
it('authenticator: a code works once, even for another challenge', async () => {
  await start(app).proves(() => 'step 7');
  const { guard, who, ask } = start(app);
  const challenge = await ask();
  assert.ok(challenge);
  assert.equal(
    (await guard.respond({ ...who, challenge: { ...challenge, answer: 'step 7' } })).allowed,
    false,
  );
  assert.equal(await start(app, 'bo').ask(), undefined, 'not enrolled');
});

it('approval: nothing is allowed until they say yes', async () => {
  const asked: string[] = [];
  let yes = false;
  await start(
    approval({
      findOwner,
      ask: async ({ reference }) => {
        asked.push(reference);
      },
      isApproved: async ({ reference }) => yes && asked.includes(reference),
    }),
  ).proves(() => {
    yes = true;
    return 'done';
  }, 'done');
});

it('picked: each user gets their own kind', async () => {
  const by = pickedBy({ pick: async ({ subject }) => (subject === 'ana' ? email : undefined) });
  await start(by).proves(lastCode);
  assert.equal(await start(by, 'bo').ask(), undefined);
});
