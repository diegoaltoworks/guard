import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { memoryStorage } from '../src/adapters/memory.js';
import { remoteIssuer } from '../src/adapters/remote-issuer.js';
import { memoryChallenge } from '../src/adapters/memory.js';
import { storedCode } from '../src/adapters/stored-code.js';
import { createGuard } from '../src/index.js';
import { next, visitors } from './visitors.js';
import type { ChallengePort, GuardEvent } from '../src/index.js';

const secret = 'test-secret-test-secret-test-secret';
function guardWith(by: ChallengePort) {
  const events: GuardEvent[] = [];
  const guard = visitors(
    createGuard({
      storage: memoryStorage(),
      secret,
      onEvent: ({ event }) => void (event.step || events.push(event)),
      strategies: {
        pay: {
          level: 'sensitive',
          limits: [{ per: 'ip', max: 99, window: '1m' }],
          challenge: { by },
        },
      },
    }),
  );
  const c = { action: 'pay' as const, signals: { ip: '1' }, resource: 'order', subject: 'r' };
  return {
    request: () => guard.request(c),
    respond: (answer: string) => guard.respond({ ...c, answer }),
    last: () => events.at(-1)!.detail,
  };
}

describe('storedCode', () => {
  const setup = () => {
    const rows = new Map<string, { codeHash: string; expiresAt: Date }>();
    const sent: string[] = [];
    const by = storedCode({
      secret,
      send: async ({ code }) => sent.push(code) > 0,
      store: {
        save: async ({ id, ...row }) => void rows.set(id, row),
        find: async ({ id }) => rows.get(id),
        remove: async ({ id }) => void rows.delete(id),
      },
    });
    return { ...guardWith(by), rows, sent };
  };

  it('issues, verifies once and tidies up', async () => {
    const { request, respond, rows, sent } = setup();
    assert.equal(next(await request()), 'challenge');
    const row = [...rows.values()][0]!;
    assert.ok(!JSON.stringify(row).includes(sent[0]!), 'the code itself is not stored');
    const life = row.expiresAt.getTime() - Date.now();
    assert.ok(life > 290_000 && life <= 300_000, 'row expires with the challenge');
    assert.equal(next(await respond('nope')), 'challenge');
    assert.equal((await respond(` ${sent[0]} `)).allowed, true);
    assert.equal(rows.size, 0);
    assert.equal((await request()).allowed, true);
  });

  it('a failure to tidy up does not refuse a right answer', async () => {
    const by = memoryChallenge({ generate: () => 'code', send: async () => true });
    const failing: ChallengePort = { ...by, forget: () => Promise.reject(new Error('down')) };
    const { request, respond } = guardWith(failing);
    await request();
    assert.equal((await respond('code')).allowed, true);
  });

  it('refuses expired and missing rows', async () => {
    const a = setup();
    await a.request();
    [...a.rows.values()][0]!.expiresAt = new Date(Date.now() - 1);
    assert.equal(next(await a.respond(a.sent[0]!)), 'challenge');
    a.rows.clear();
    assert.equal(next(await a.respond(a.sent[0]!)), 'challenge');
  });
});

describe('remoteIssuer', () => {
  let mode: 'ok' | 'error' | 'odd' | 'slow' | 'redirect' = 'ok';
  const calls: { path: string; auth: string | undefined; body: Record<string, unknown> }[] = [];
  const server = createServer((req, res) => {
    let text = '';
    req.on('data', (d: Buffer) => {
      text += d.toString();
    });
    req.on('end', () => {
      const body = JSON.parse(text) as Record<string, unknown>;
      calls.push({ path: req.url!, auth: req.headers.authorization, body });
      if (mode === 'slow')
        return void setTimeout(() => res.end('{"sent":true,"verified":true}'), 1_500).unref();
      if (mode === 'error') return void res.writeHead(500).end('{"sent":true,"verified":true}');
      if (mode === 'redirect') return void res.writeHead(307, { location: '/elsewhere' }).end();
      res.end(
        JSON.stringify(
          mode === 'odd'
            ? { sent: 'yes', verified: 'true' }
            : { sent: body['subject'] !== 'nobody', verified: body['answer'] === '42' },
        ),
      );
    });
  });
  let url = '';
  before(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/`;
  });
  after(() => {
    server.closeAllConnections();
    server.close();
  });
  const setup = (timeoutMs = 5_000) =>
    guardWith(remoteIssuer({ url, timeoutMs, headers: () => ({ authorization: 'Bearer t' }) }));

  it('issues and verifies over HTTP', async () => {
    mode = 'ok';
    const { request, respond } = setup();
    assert.equal(next(await request()), 'challenge');
    assert.equal(next(await respond('41')), 'challenge');
    assert.equal((await respond('42')).allowed, true);
    assert.deepEqual(
      calls.map((c) => c.path),
      ['/v1/issue', '/v1/verify', '/v1/verify'],
    );
    assert.ok(calls.every((c) => c.auth === 'Bearer t' && c.body.id === calls[0]!.body.id));
    assert.equal(calls[0]!.body.expiresInMs, 300_000);
  });

  it('never grants on an error, odd answer, timeout or redirect', async () => {
    for (const bad of ['error', 'odd', 'slow', 'redirect'] as const) {
      mode = 'ok';
      const { request, respond, last } = setup(bad === 'slow' ? 500 : undefined);
      await request();
      mode = bad;
      assert.equal(next(await respond('42')), 'challenge', bad);
      assert.equal(last(), 'verify_error', bad);
      mode = 'ok';
      assert.equal((await respond('42')).allowed, true, `${bad}: works once the service recovers`);
    }
    for (const bad of ['error', 'odd', 'slow', 'redirect'] as const) {
      mode = bad;
      assert.equal(next(await setup(bad === 'slow' ? 500 : undefined).request()), 'stop', bad);
    }
  });

  it('insists on https', () => {
    assert.throws(() => remoteIssuer({ url: 'http://verify.example.com' }));
    assert.doesNotThrow(() => remoteIssuer({ url: 'https://verify.example.com' }));
  });
});

describe('memoryChallenge', () => {
  const challenge = { id: 'one', subject: 's', resource: 'r', action: 'a', metadata: {} };
  const issue = (by: ReturnType<typeof memoryChallenge>, id = 'one', expiresInMs = 1_000) =>
    by.issue({ challenge: { ...challenge, id }, signals: {}, expiresInMs });
  const verify = (by: ReturnType<typeof memoryChallenge>, answer: string, id = 'one') =>
    by.verify({ challenge: { ...challenge, id }, signals: {}, answer });

  it('accepts the code it sent until it is told to forget it, for that challenge and in that process', async () => {
    const sent: string[] = [];
    const make = () =>
      memoryChallenge({
        send: async ({ code }) => {
          sent.push(code);
          return true;
        },
      });
    const by = make();
    assert.equal(await issue(by), true);
    const code = sent[0] ?? '';
    assert.match(code, /^\d{6}$/);
    assert.equal(await verify(by, `x${code}`), false);
    assert.equal(await verify(by, code, 'two'), false);
    assert.equal(await verify(make(), code), false);
    assert.equal(await verify(by, code), true);
    assert.equal(await verify(by, code), true, 'the guard decides when it is used');
    await by.forget?.({ challenge });
    assert.equal(await verify(by, code), false);
  });
  it('forgets a code when its time is up, and says when nobody was there', async () => {
    const by = memoryChallenge({ generate: () => 'code', send: async () => false });
    assert.equal(await issue(by, 'one', 0), false);
    assert.equal(await verify(by, 'code'), false);
  });
});
