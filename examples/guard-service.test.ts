import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, it } from 'node:test';
import { memoryStorage } from '@diegoaltoworks/guard/memory';
import { remoteGuard } from '@diegoaltoworks/guard/remote-guard';
import { createUpstream, createDownstream, createService } from './guard-service.js';

const tokens = {
  downstream: 'downstream-token-downstream-token',
  upstream: 'upstream-token-upstream-token-up',
};
const sent: string[] = [];
const server = createServer(
  createService({
    storage: memoryStorage(),
    secret: 'guard-secret-guard-secret-guard-secret',
    codeSecret: 'code-secret-code-secret-code-secret-',
    send: async ({ code }) => sent.push(code) > 0,
    tokens,
  }),
);
await new Promise<void>((done) => {
  server.listen(0, '127.0.0.1', done);
});
after(() => {
  server.closeAllConnections();
  server.close();
});
const url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
const guardFor = (app: keyof typeof tokens) =>
  remoteGuard<'changeEmail'>({ url, headers: () => ({ authorization: `Bearer ${tokens[app]}` }) });

const saved: string[] = [];
const upstream = createUpstream({
  guard: guardFor('upstream'),
  save: async ({ newEmail }) => void saved.push(newEmail),
});
const downstream = createDownstream({ guard: guardFor('downstream'), upstream });
const change = {
  accountId: 'user-42',
  newEmail: 'new@example.com',
  signals: { device: 'd1', ip: '203.0.113.7' },
};

it('asks in one app and acts in another, through one guard service', async () => {
  const { challenge } = await downstream.changeEmail(change);
  assert.ok(challenge);
  assert.deepEqual(saved, []);
  assert.deepEqual(
    await downstream.changeEmail({ ...change, challenge: { ...challenge, answer: sent[0] ?? '' } }),
    { allowed: true },
  );
  assert.deepEqual(saved, ['new@example.com']);
});

it('refuses a change that did not come through the downstream server', async () => {
  assert.deepEqual(await upstream.changeEmail({ ...change, grant: undefined }), { allowed: false });
  assert.equal(saved.length, 1);
});

it('gives each app only its own calls', async () => {
  await assert.rejects(
    guardFor('downstream').redeem({
      intent: {
        resource: 'account',
        subject: 'x',
        action: 'changeEmail',
        metadata: { newEmail: 'x' },
      },
    }),
    { status: 403 },
  );
  assert.equal((await fetch(`${url}/health`)).status, 200);
});
