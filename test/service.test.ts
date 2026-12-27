import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { RequestListener, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, it } from 'node:test';
import { appsByToken, guardService } from '../src/adapters/guard-service.js';
import type { AppWithTokens, ServiceProblem } from '../src/adapters/guard-service.js';
import { localIssuer } from '../src/adapters/local-issuer.js';
import { memoryStorage } from '../src/adapters/memory.js';
import { HttpError, remoteGuard } from '../src/adapters/remote-guard.js';
import type { RemoteGuard, RemoteGuardOptions } from '../src/adapters/remote-guard.js';
import { createGuard } from '../src/index.js';
import type { StoragePort } from '../src/index.js';

const secret = 'test-secret-test-secret-test-secret';
const tokens = { downstream: 'b'.repeat(32), upstream: 'a'.repeat(32), admin: 'z'.repeat(32) };
const change = {
  resource: 'account',
  subject: 'A',
  action: 'change',
  metadata: { to: 'new' },
} as const;
const look = { resource: 'order', subject: '7', action: 'look' } as const;
const signals = { ip: '1' };

const open: Server[] = [];
afterEach(() => {
  for (const s of open.splice(0)) {
    s.closeAllConnections();
    s.close();
  }
});
async function listen(listener: RequestListener) {
  const server = createServer(listener);
  open.push(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const apps: readonly AppWithTokens[] = [
  {
    name: 'downstream',
    tokens: [tokens.downstream],
    can: { change: ['request', 'respond'], look: ['request', 'reportFailure'] },
  },
  { name: 'upstream', tokens: [tokens.upstream, 'n'.repeat(32)], can: { change: ['redeem'] } },
  {
    name: 'admin',
    tokens: [tokens.admin],
    can: {
      change: ['request', 'respond', 'redeem'],
      look: ['request', 'respond', 'redeem', 'reportFailure'],
    },
    admin: true,
  },
];

function localGuard(storage: StoragePort = memoryStorage()) {
  const sent: string[] = [];
  const by = localIssuer({ secret, send: async ({ code }) => sent.push(code) > 0 });
  const guard = createGuard({
    storage,
    secret,
    strategies: {
      change: {
        level: 'sensitive',
        limits: [{ per: 'ip', max: 50, window: '1m' }],
        challenge: { by },
      },
      look: {
        level: 'open',
        limits: [
          { per: 'ip', max: 2, window: '1m' },
          { per: 'subject', count: 'failures', max: 2, window: '1m', onHit: 'protect' },
        ],
        challenge: { by },
      },
    },
  });
  return { guard, sent };
}

async function setup(storage?: StoragePort) {
  const { guard, sent } = localGuard(storage);
  const problems: ServiceProblem[] = [];
  const url = await listen(
    guardService({ guard, appOf: appsByToken({ apps }), onProblem: (p) => void problems.push(p) }),
  );
  const as = (name: keyof typeof tokens, more: Partial<RemoteGuardOptions> = {}) =>
    remoteGuard({ url, headers: () => ({ authorization: `Bearer ${tokens[name]}` }), ...more });
  const post = (path: string, body: string, token = tokens.admin) =>
    fetch(url + path, { method: 'POST', body, headers: { authorization: `Bearer ${token}` } });
  return { url, guard, sent, problems, as, post };
}

describe('a guard in its own service', () => {
  it('lets one app ask, and another redeem', async () => {
    const t = await setup();
    const [downstream, upstream] = [t.as('downstream'), t.as('upstream')];
    const { challenge } = await downstream.request({ intent: change, signals });
    assert.ok(challenge);
    assert.deepEqual(
      await downstream.respond({
        intent: change,
        signals,
        challenge: { ...challenge, answer: 'no' },
      }),
      { allowed: false, challenge },
    );
    const { allowed, grant } = await downstream.respond({
      intent: change,
      signals,
      challenge: { ...challenge, answer: t.sent[0]! },
    });
    assert.ok(allowed && grant);
    const other = { ...change, metadata: { to: 'other' } };
    assert.deepEqual(await upstream.redeem({ intent: other, signals, grant }), { allowed: false });
    assert.deepEqual(await upstream.redeem({ intent: change, signals, grant }), { allowed: true });
    assert.deepEqual(await upstream.redeem({ intent: change, signals, grant }), { allowed: false });
  });

  /** One script, run against a guard here and a guard over HTTP. */
  async function script(guard: RemoteGuard, sent: readonly string[]) {
    const seen: unknown[] = [];
    const first = await guard.request({ intent: change, signals });
    seen.push(first.allowed, Object.keys(first));
    const challenge = { ...first.challenge!, answer: sent[0]! };
    const { grant, ...answered } = await guard.respond({ intent: change, signals, challenge });
    seen.push(
      answered,
      await guard
        .request({ intent: change, signals, grant })
        .then((r) => r.grant?.id === grant?.id),
    );
    seen.push(
      await guard.redeem({ intent: change, signals, grant }),
      await guard.redeem({ intent: change, signals, grant }),
    );
    for (let i = 0; i < 3; i++) seen.push((await guard.request({ intent: look, signals })).allowed);
    seen.push(typeof (await guard.request({ intent: look, signals })).retryAfter);
    seen.push(await guard.request({ intent: look })); // a signal is missing
    for (let i = 0; i < 2; i++) await guard.reportFailure({ intent: look, signals: { ip: '2' } });
    seen.push(Object.keys(await guard.request({ intent: look, signals: { ip: '3' } })));
    await guard.ban({ signal: 'ip', value: '4' });
    seen.push(await guard.request({ intent: look, signals: { ip: '4' } }));
    await guard.unban({ signal: 'ip', value: '4' });
    seen.push(Object.keys(await guard.request({ intent: look, signals: { ip: '4' } })));
    await guard.block({ signal: 'ip', value: '5', duration: '1m' });
    seen.push(typeof (await guard.request({ intent: change, signals: { ip: '5' } })).retryAfter);
    await guard.unblock({ signal: 'ip', value: '5' });
    seen.push(Object.keys(await guard.request({ intent: change, signals: { ip: '5' } })));
    for (const wrong of [
      { intent: { ...change, metadata: { at: new Date() } } },
      { intent: { ...change, metadata: { gone: undefined } } },
      { intent: { ...change, subject: '' } },
      { intent: { ...change, extra: 1 } },
      { intent: change, signals: { subject: 'x' } },
      { intent: change, signals: null },
    ])
      seen.push(
        await guard.request(wrong as never).then(
          () => 'answered',
          () => 'threw',
        ),
      );
    return seen;
  }
  it('gives the same results as a guard in the app', async () => {
    const here = localGuard();
    const there = await setup();
    const expected = await script(here.guard, here.sent);
    const [no, challenge] = [{ allowed: false }, ['allowed', 'challenge']];
    assert.deepEqual(expected, [
      false,
      challenge,
      { allowed: true },
      true,
      { allowed: true },
      no,
      true,
      true,
      false,
      'number',
      no,
      challenge,
      no,
      challenge,
      'number',
      challenge,
      ...Array.from({ length: 6 }, () => 'threw'),
    ]);
    assert.deepEqual(await script(there.as('admin'), there.sent), expected);
  });

  it('gives a grant to one caller only, across copies of the service', async () => {
    const storage = memoryStorage();
    const [one, two] = [await setup(storage), await setup(storage)];
    const { challenge } = await one.as('downstream').request({ intent: change, signals });
    const { grant } = await two
      .as('downstream')
      .respond({ intent: change, signals, challenge: { ...challenge!, answer: one.sent[0]! } });
    const results = await Promise.all(
      Array.from({ length: 40 }, (_, i) =>
        (i % 2 ? one : two).as('upstream').redeem({ intent: change, signals, grant }),
      ),
    );
    assert.equal(results.filter((r) => r.allowed).length, 1);
  });
});

describe('who may call the service', () => {
  it('refuses a call that the app was not given, before the guard sees it', async () => {
    const t = await setup();
    const status = { status: 403 };
    await assert.rejects(t.as('downstream').redeem({ intent: change, signals }), status);
    await assert.rejects(t.as('upstream').request({ intent: change, signals }), status);
    await assert.rejects(t.as('upstream').request({ intent: look, signals }), status);
    await assert.rejects(t.as('downstream').ban({ signal: 'ip', value: '1' }), status);
    for (const action of ['constructor', '__proto__', 'missing']) {
      await assert.rejects(
        t.as('downstream').request({ intent: { ...change, action }, signals }),
        status,
      );
    }
    await assert.rejects(t.as('upstream').request({ intent: look, signals }), HttpError);
    assert.equal(t.sent.length, 0);
    assert.deepEqual(t.problems[0], {
      status: 403,
      call: 'redeem',
      app: 'downstream',
      error: undefined,
    });
  });

  it('refuses an app it does not know', async () => {
    const t = await setup();
    for (const headers of [
      {},
      { authorization: 'Bearer nope' },
      { authorization: `Basic ${tokens.downstream}` },
    ]) {
      await assert.rejects(
        remoteGuard({
          url: t.url,
          headers: () => headers as Record<string, string>,
          allowWhenDown: ['look'],
        }).request({ intent: look, signals }),
        { status: 401 },
      );
    }
  });

  it('takes an old and a new token, and refuses weak or shared ones', async () => {
    const t = await setup();
    assert.equal(
      (await t.post('/v1/redeem', JSON.stringify({ intent: change, signals }), 'n'.repeat(32)))
        .status,
      200,
    );
    const app = { name: 'x', can: {} };
    assert.throws(() => appsByToken({ apps: [{ ...app, tokens: [] }] }), /no token/);
    assert.throws(() => appsByToken({ apps: [{ ...app, tokens: ['short'] }] }), /32 characters/);
    assert.throws(
      () => appsByToken({ apps: [{ ...app, tokens: [process.env.NOT_SET!] }] }),
      /32 characters/,
    );
    assert.throws(
      () =>
        appsByToken({
          apps: [
            { ...app, tokens: [tokens.downstream] },
            { ...app, tokens: [tokens.downstream] },
          ],
        }),
      /already in use/,
    );
  });

  it('answers a malformed call with a status, and nothing about why', async () => {
    const t = await setup();
    const good = JSON.stringify({ intent: change, signals });
    for (const [path, body, status] of [
      ['/v1/request', '{', 400],
      ['/v1/request', '[]', 400],
      ['/v1/request', '{}', 400],
      ['/v1/request', '{"intent":{"action":"change"}}', 400],
      [
        '/v1/request',
        '{"intent":{"resource":"order","subject":{"id":7},"action":"look"},"signals":{"ip":"1"}}',
        400,
      ],
      ['/v1/ban', '{"signal":"ip","value":"1","duration":"soon"}', 400],
      ['/v1/block', '{"signal":"ip","value":"1"}', 400],
      ['/v1/ban', '{"signal":"ip"}', 400],
      ['/v1/ban', '{"signal":"ip","value":"1","duration":null}', 400],
      ['/v1/run', good, 404],
      ['/v2/request', good, 404],
      ['/v1/constructor', good, 404],
      ['/v1/request', `"${'x'.repeat(70_000)}"`, 413],
    ] as const) {
      const reply = await t.post(path, body);
      assert.deepEqual([path, reply.status, await reply.text()], [path, status, '{}']);
    }
    assert.equal((await fetch(`${t.url}/v1/request`)).status, 404);
    assert.equal(
      (await t.post('/internal/v1/request', good)).status,
      200,
      'it can sit under a path',
    );
  });
});

describe('when the guard service is down', () => {
  const args = { intent: change, signals };
  const everything = async (guard: RemoteGuard) => [
    await guard.request(args),
    await guard.respond({ ...args, challenge: { id: 'x', answer: '1' } }),
    await guard.redeem(args),
  ];
  const no = { allowed: false };

  it('refuses, and says why only to onError', async () => {
    const errors: string[] = [];
    const guard = remoteGuard({
      url: 'http://127.0.0.1:1',
      onError: ({ call }) => void errors.push(call),
    });
    assert.deepEqual(await everything(guard), [no, no, no]);
    await guard.reportFailure({ intent: look, signals });
    assert.deepEqual(errors, ['request', 'respond', 'redeem', 'reportFailure']);
    await assert.rejects(guard.ban({ signal: 'ip', value: '1' }));
  });

  it('gives the same answer when onError fails', async () => {
    const thrown = remoteGuard({
      url: 'http://127.0.0.1:1',
      onError: () => {
        throw new Error('the logger is down');
      },
    });
    const rejected = remoteGuard({
      url: 'http://127.0.0.1:1',
      onError: async () => {
        throw new Error('the logger is down');
      },
    });
    assert.deepEqual(
      [await everything(thrown), await everything(rejected)],
      [
        [no, no, no],
        [no, no, no],
      ],
    );
  });

  it('stops waiting for the headers too', { timeout: 5_000 }, async (t) => {
    const guard = remoteGuard({
      url: 'http://127.0.0.1:1',
      timeoutMs: 50,
      headers: () => new Promise(() => undefined),
    });
    // Its own timer does not keep the process alive.
    const alive = setInterval(() => undefined, 1_000);
    t.after(() => clearInterval(alive));
    assert.deepEqual(await everything(guard), [no, no, no]);
  });

  it('allows a request only for the actions you list, and never a redeem', async () => {
    const guard = remoteGuard({ url: 'http://127.0.0.1:1', allowWhenDown: ['look'] });
    assert.deepEqual(await guard.request({ intent: look, signals }), { allowed: true });
    assert.deepEqual(await guard.redeem({ intent: look, signals }), no);
    assert.deepEqual(await guard.request(args), no);
  });

  it('never takes a strange reply for a yes', async () => {
    for (const [status, body] of [
      [200, ''],
      [200, '{}'],
      [200, 'true'],
      [200, '[]'],
      [200, '{"allowed":"true"}'],
      [200, '{"allowed":1}'],
      [204, ''],
      [500, '{"allowed":true}'],
      [503, '{"allowed":true}'],
      [429, '{"allowed":true}'],
      [302, '{"allowed":true}'],
    ] as const) {
      const url = await listen(
        (_, res) =>
          void res
            .writeHead(status, { location: '/elsewhere' })
            .end(status === 204 ? undefined : body),
      );
      assert.deepEqual(await everything(remoteGuard({ url })), [no, no, no], `${status} ${body}`);
    }
  });

  it('sends a call once, even if the reply is lost or late', async () => {
    let calls = 0;
    const lost = await listen((req) => {
      calls++;
      req.socket.destroy();
    });
    assert.deepEqual(await remoteGuard({ url: lost }).redeem(args), no);
    assert.equal(calls, 1);
    const late = await listen(() => {
      calls++;
    });
    assert.deepEqual(await remoteGuard({ url: late, timeoutMs: 50 }).redeem(args), no);
    assert.equal(calls, 2);
  });

  it('refuses when the storage behind it is down', async () => {
    const down = new Proxy(memoryStorage(), { get: () => () => Promise.reject(new Error('down')) });
    const t = await setup(down);
    assert.deepEqual(await everything(t.as('admin')), [no, no, no]);
    await assert.rejects(t.as('admin').ban({ signal: 'ip', value: '1' }), { status: 500 });
  });

  it('needs https, unless you say the network is secure', () => {
    assert.throws(() => remoteGuard({ url: 'http://guard.internal' }), /https/);
    assert.throws(() => remoteGuard({ url: 'ftp://guard.internal', allowHttp: true }), /https/);
    remoteGuard({ url: 'http://guard.internal', allowHttp: true });
  });

  it('an upstream app can not act on an open action that the guard never allowed', async () => {
    const guard = createGuard({
      storage: memoryStorage(),
      secret,
      strategies: {
        look: { level: 'open', grants: 'always', limits: [{ per: 'ip', max: 1, window: '1m' }] },
      },
    });
    const apps = [
      { name: 'downstream', tokens: [tokens.downstream], can: { look: ['request'] } },
      { name: 'upstream', tokens: [tokens.upstream], can: { look: ['redeem'] } },
    ] as const;
    const url = await listen(guardService({ guard, appOf: appsByToken({ apps }) }));
    const as = (name: 'downstream' | 'upstream') =>
      remoteGuard({ url, headers: () => ({ authorization: `Bearer ${tokens[name]}` }) });
    const asked = await as('downstream').request({ intent: look, signals });
    assert.ok(asked.grant);
    assert.ok((await as('downstream').request({ intent: look, signals })).retryAfter);
    const redeem = (grant = asked.grant) => as('upstream').redeem({ intent: look, signals, grant });
    assert.deepEqual(await as('upstream').redeem({ intent: look, signals }), { allowed: false });
    assert.deepEqual(await redeem({ id: 'made-up' }), { allowed: false });
    assert.deepEqual(await redeem(), { allowed: true });
    assert.deepEqual(await redeem(), { allowed: false });
  });
});
