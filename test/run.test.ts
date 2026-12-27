import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { memoryStorage } from '../src/adapters/memory.js';
import { localIssuer } from '../src/adapters/local-issuer.js';
import { createGuard } from '../src/index.js';
import type { GuardEvent, RunArgs, StoragePort, Strategy } from '../src/index.js';

const secret = 'test-secret-test-secret-test-secret';
const limits = [{ per: 'ip', max: 9, window: '1m' }] as const;
const intent = { resource: 'account', subject: 'A', action: 'change' } as const;

function setup(more: Partial<Strategy> = {}, storage: StoragePort = memoryStorage()) {
  const sent: string[] = [];
  const calls: string[] = [];
  let writes = 0;
  const by = localIssuer({ secret, send: async ({ code }) => sent.push(code) > 0 });
  const strategy = { level: 'sensitive', limits, challenge: { by }, ...more } as Strategy;
  const guard = createGuard({
    storage,
    secret,
    strategies: { change: strategy },
    onEvent: ({ event }: { event: GuardEvent }) => {
      if (!event.step) calls.push(event.call);
    },
  });
  const run = (
    challenge?: RunArgs['challenge'],
    act: () => unknown = () => `write ${String(++writes)}`,
  ) => guard.run({ intent, signals: { ip: '1' }, challenge, act });
  return { guard, run, sent, calls, writes: () => writes };
}

describe('run', () => {
  it('asks first, then takes the challenge back with its answer and acts once', async () => {
    const t = setup();
    const { challenge, ...rest } = await t.run();
    assert.ok(challenge);
    assert.deepEqual([rest, t.writes()], [{ allowed: false }, 0]);
    assert.deepEqual(await t.run({ ...challenge, answer: 'nope' }), { allowed: false, challenge });
    assert.equal(t.writes(), 0);
    assert.deepEqual(await t.run({ ...challenge, answer: t.sent[0]! }), {
      allowed: true,
      result: 'write 1',
    });
    assert.deepEqual(await t.run({ ...challenge, answer: t.sent[0]! }), { allowed: false });
    assert.equal(t.writes(), 1);
    assert.deepEqual(t.calls, ['request', 'respond', 'respond', 'redeem', 'respond']);
  });

  it('asked again with the challenge and no answer, sends no second code', async () => {
    const t = setup();
    const { challenge } = await t.run();
    assert.deepEqual(await t.run(challenge), { allowed: false, challenge });
    assert.equal(t.sent.length, 1);
  });

  it('an empty answer is a wrong answer, not a new request', async () => {
    const t = setup();
    const { challenge } = await t.run();
    assert.ok(challenge);
    await t.run({ ...challenge, answer: '' });
    assert.equal(t.calls.at(-1), 'respond');
  });

  it('goes straight through when nothing asks for a challenge', async () => {
    const t = setup({ level: 'open' });
    assert.deepEqual([await t.run(), t.writes()], [{ allowed: true, result: 'write 1' }, 1]);
  });

  it('acts once when two calls bring the same answer together', async () => {
    const t = setup();
    const { challenge } = await t.run();
    assert.ok(challenge);
    const answered = { ...challenge, answer: t.sent[0]! };
    await Promise.all([t.run(answered), t.run(answered), t.run(answered)]);
    assert.equal(t.writes(), 1);
  });

  it('never acts on a wait, a stop or broken storage', async () => {
    const full = setup({ level: 'open', limits: [{ per: 'ip', max: 1, window: '1m' }] });
    await full.run();
    assert.ok((await full.run()).retryAfter);
    assert.equal(full.writes(), 1);
    const closed = setup({ mode: 'closed' });
    assert.deepEqual([await closed.run(), closed.writes()], [{ allowed: false }, 0]);
    const broken = new Proxy({} as StoragePort, {
      get: () => async () => {
        throw new Error('down');
      },
    });
    const down = setup({ level: 'open', onStorageError: 'allowed' }, broken);
    assert.deepEqual(
      [await down.run(), down.writes()],
      [{ allowed: false }, 0],
      'redeem always refuses when it cannot check',
    );
  });

  it('gives back what act returned, and only when it ran', async () => {
    const t = setup({ level: 'open', limits: [{ per: 'ip', max: 2, window: '1m' }] });
    const go = <T>(act: () => T | Promise<T>) => t.guard.run({ intent, signals: { ip: '1' }, act });
    const saved = await go(async () => ({ id: 7 }));
    assert.equal(saved.allowed && saved.result.id, 7);
    assert.deepEqual(await go(() => undefined), { allowed: true, result: undefined });
    assert.equal('result' in (await go(() => 'never')), false);
  });

  it('waits for the act, and passes on its error with the grant used', async () => {
    const t = setup();
    const { challenge } = await t.run();
    assert.ok(challenge);
    const answered = { ...challenge, answer: t.sent[0]! };
    await assert.rejects(
      t.run(answered, async () => {
        throw new Error('database');
      }),
      /database/,
    );
    assert.equal((await t.run(answered)).allowed, false);
  });
});
