import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { guardedAction } from '../examples/client.js';
import type { View } from '../examples/client.js';
import { memoryStorage } from '../src/adapters/memory.js';
import { localIssuer } from '../src/adapters/local-issuer.js';
import { createGuard } from '../src/index.js';
import { next } from './visitors.js';
import type { From, Strategy } from '../src/index.js';

const secret = 'test-secret-test-secret-test-secret';

describe('client guide', () => {
  let sent: string[] = [];
  let writes: string[] = [];
  let calls = 0;
  let drop = false;
  let fail = false;
  let strategy: Strategy;
  let guard: ReturnType<typeof make>;
  let url = '';
  const by = localIssuer({ secret, send: async (m) => sent.push(m.code) > 0 });
  const make = () =>
    createGuard({
      storage: memoryStorage(),
      secret,
      strategies: { get: (_: From<'change'>) => strategy },
    });

  // The same shape as examples/server.ts.
  const server = createServer(async (req, res) => {
    calls++;
    let text = '';
    for await (const chunk of req) text += String(chunk);
    const { to, challenge } = JSON.parse(text) as {
      to: string;
      challenge?: { id: string; answer?: string };
    };
    const args = {
      intent: { resource: 'account', subject: 'A', action: 'change', metadata: { to } },
      signals: { ip: '1' },
    } as const;
    const result =
      challenge?.answer !== undefined
        ? await guard.respond({
            ...args,
            challenge: { id: challenge.id, answer: challenge.answer },
          })
        : await guard.request({ ...args, challenge });
    if (result.allowed) {
      if (fail) return void res.writeHead(500).end();
      writes.push(to);
    }
    if (drop) return void res.destroy();
    const status = { allowed: 200, challenge: 202, wait: 429, stop: 403 }[next(result)];
    res.writeHead(status).end(JSON.stringify(result.allowed ? { allowed: true } : result));
  });
  before(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  });
  after(() => {
    server.closeAllConnections();
    server.close();
  });

  function setup(s: Strategy) {
    strategy = s;
    guard = make();
    sent = [];
    writes = [];
    calls = 0;
    drop = false;
    fail = false;
    const open = (to: string, challenge?: { id: string }) => {
      const views: View[] = [];
      const action = guardedAction({
        url,
        details: { to },
        render: (v) => void views.push(v),
        challenge,
      });
      const kept = () => views.flatMap((v) => (v.name === 'code' ? [v.challenge] : [])).at(-1);
      return { ...action, kept, views, last: () => plain(views.at(-1)!) };
    };
    return open;
  }
  /** Without the id, which is new every time. */
  const plain = (v: View) => (v.name === 'code' ? { name: v.name, wrong: v.wrong } : v);
  const limits = [{ per: 'ip', max: 99, window: '1m' }] as const;
  const sensitive = (more = {}): Strategy => ({
    level: 'sensitive',
    limits,
    challenge: { by, ...more },
  });
  const wrong = (code: string) => (code === '000000' ? '000001' : '000000');

  it('1. straight through', async () => {
    const a = setup({ level: 'open', limits })('X');
    await a.start();
    assert.deepEqual(a.views, [{ name: 'sending' }, { name: 'done' }]);
  });

  it('2 and 3. code needed, one wrong try, then done', async () => {
    const a = setup(sensitive())('X');
    await a.start();
    assert.deepEqual(a.last(), { name: 'code', wrong: false });
    await a.enter(wrong(sent[0]!));
    assert.deepEqual(a.last(), { name: 'code', wrong: true });
    await a.enter(` ${sent[0]!} `);
    assert.deepEqual([a.last(), writes], [{ name: 'done' }, ['X']]);
  });

  it('4. out of tries, then a new code', async () => {
    const a = setup(sensitive({ maxTries: 1 }))('X');
    await a.start();
    await a.enter(wrong(sent[0]!));
    assert.deepEqual(a.last(), { name: 'stopped', again: true });
    await a.start();
    assert.equal(sent.length, 2);
    await a.enter(sent[1]!);
    assert.equal(a.last().name, 'done');
  });

  it('4. an expired code gives the same answer', async () => {
    const a = setup(sensitive({ expires: 40 }))('X');
    await a.start();
    await sleep(70);
    await a.enter(sent[0]!);
    assert.deepEqual(a.last(), { name: 'stopped', again: true });
  });

  it('5. two at once: each code approves only its own action', async () => {
    const open = setup(sensitive());
    const [first, second] = [open('X'), open('Y')];
    await first.start();
    await second.start();
    await second.enter(sent[0]!);
    assert.deepEqual(second.last(), { name: 'code', wrong: true });
    await second.enter(sent[1]!);
    await first.enter(sent[0]!);
    assert.deepEqual(writes, ['Y', 'X']);
  });

  it('6. wait: nothing is sent early, the button comes back, and nothing retries by itself', async () => {
    const a = setup({ level: 'open', limits: [{ per: 'ip', max: 1, window: 900 }] })('X');
    await a.start();
    const b = guardedActionOn('X');
    await b.start();
    assert.equal(b.last().name, 'wait');
    const before = calls;
    await b.start();
    assert.equal(calls, before);
    await sleep(1_100);
    assert.deepEqual([b.last().name, calls], ['ready', before]);
    await b.start();
    assert.equal(b.last().name, 'done');
  });
  const guardedActionOn = (to: string) => {
    const views: View[] = [];
    return {
      ...guardedAction({ url, details: { to }, render: (v) => void views.push(v) }),
      last: () => views.at(-1)!,
    };
  };

  it('7. stopped: a ban or a closed action offers nothing', async () => {
    const a = setup({ ...sensitive(), mode: 'closed' })('X');
    await a.start();
    assert.deepEqual(a.last(), { name: 'stopped', again: false });
    const before = calls;
    await a.start();
    assert.equal(calls, before);
  });

  it('8. no answer: the write may have happened, so nothing is repeated', async () => {
    const a = setup({ level: 'open', limits })('X');
    drop = true;
    await a.start();
    assert.deepEqual([a.last().name, writes], ['unknown', ['X']]);
    await a.start();
    assert.equal(calls, 1);
  });

  it('9. double clicks send once', async () => {
    const a = setup(sensitive())('X');
    await Promise.all([a.start(), a.start(), a.start()]);
    assert.equal(calls, 1);
    await Promise.all([a.enter(sent[0]!), a.enter(sent[0]!)]);
    assert.deepEqual([calls, writes, a.last().name], [2, ['X'], 'done']);
  });

  it('10. the strategy changes and the client does not', async () => {
    const open = setup({ level: 'open', limits });
    const a = open('X');
    await a.start();
    strategy = sensitive();
    const b = open('Y');
    await b.start();
    assert.deepEqual([a.last().name, b.last().name], ['done', 'code']);
  });

  it('a refresh: with the id kept, nothing is sent again', async () => {
    const open = setup(sensitive());
    const before = open('X');
    await before.start();
    const refreshed = open('X', before.kept());
    await refreshed.start();
    assert.deepEqual([refreshed.last(), sent.length], [{ name: 'code', wrong: false }, 1]);
    await refreshed.enter(sent[0]!);
    assert.deepEqual(writes, ['X']);
  });

  it('a refresh: with the id lost, a new code is sent and only that one works', async () => {
    const open = setup(sensitive());
    await open('X').start();
    const refreshed = open('X');
    await refreshed.start();
    assert.equal(sent.length, 2);
    await refreshed.enter(sent[0]!);
    assert.deepEqual(refreshed.last(), { name: 'code', wrong: true });
    await refreshed.enter(sent[1]!);
    assert.deepEqual(writes, ['X']);
  });

  it('a changed mind: starting something else with the old id ends the old code', async () => {
    const open = setup(sensitive());
    const before = open('X');
    await before.start();
    const after = open('Y', before.kept());
    await after.start();
    await before.enter(sent[0]!);
    assert.deepEqual(before.last(), { name: 'stopped', again: true });
    await after.enter(sent[1]!);
    assert.deepEqual(writes, ['Y']);
  });

  it('no code arrived: starting again sends a new one', async () => {
    const open = setup(sensitive());
    await open('X').start();
    const again = open('X');
    await again.start();
    assert.equal(sent.length, 2);
    await again.enter(sent[1]!);
    assert.deepEqual(writes, ['X']);
  });

  it('the write fails after the code: nothing changed, and it takes a new code', async () => {
    const open = setup(sensitive());
    const a = open('X');
    await a.start();
    fail = true;
    await a.enter(sent[0]!);
    assert.deepEqual([a.last().name, writes], ['unknown', []]);
    fail = false;
    const again = open('X');
    await again.start();
    assert.deepEqual([again.last().name, sent.length], ['code', 2]);
  });
});
