/** `timeoutMs`: one call never takes longer, whatever hangs. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { memoryStorage } from '../src/adapters/memory.js';
import { createGuard } from '../src/index.js';
import type { ChallengePort, GuardEvent, GuardOptions, StoragePort } from '../src/index.js';
import { next } from './visitors.js';

const secret = 'test-secret-test-secret-test-secret';
const limits = [{ per: 'ip', max: 100, window: '1m' }] as const;
const signals = { ip: '1' };
const on = <A extends string>(action: A) => ({
  intent: { resource: 'order', subject: 'r', action } as const,
  signals,
});
const never = () => new Promise<never>(() => {});
const hangs = new Proxy({} as StoragePort, { get: () => never });
const yes: ChallengePort = { issue: async () => true, verify: async () => true };
type Actions = 'open' | 'lenient' | 'climb' | 'pay' | 'watched';

function setup(options: Partial<GuardOptions<Actions>> = {}, by: ChallengePort = yes) {
  const events: GuardEvent[] = [];
  const guard = createGuard<Actions>({
    storage: memoryStorage(),
    secret,
    timeoutMs: 40,
    onEvent: ({ event }) => void events.push(event),
    strategies: {
      open: { level: 'open', limits },
      lenient: { level: 'open', limits, onStorageError: 'allowed' },
      climb: {
        level: 'open',
        limits: [
          { per: 'ip', max: 1, window: '1h', onHit: 'escalate' },
          { per: 'ip', count: 'failures', max: 5, window: '1h', onHit: 'escalate' },
        ],
        escalation: { ip: { steps: ['challenge'] } },
        challenge: { by, discreet: false },
        onStorageError: 'allowed',
      },
      pay: { level: 'sensitive', limits, challenge: { by } },
      watched: { level: 'open', limits, mode: 'observe' },
    },
    ...options,
  });
  return { guard, events, last: () => events.filter((e) => !e.step).at(-1)! };
}

describe('timeoutMs', () => {
  it('answers as if storage were down', async () => {
    const { guard, last } = setup({ storage: hangs });
    assert.deepEqual(await guard.request(on('open')), { allowed: false });
    assert.deepEqual([last().outcome, last().detail], ['error', 'timeout']);
    assert.deepEqual(await guard.request(on('lenient')), { allowed: true });
    assert.deepEqual(await guard.request(on('watched')), { allowed: true });
    assert.deepEqual(await guard.request(on('pay')), { allowed: false });
    assert.deepEqual(await guard.redeem(on('lenient')), { allowed: false });
    const challenge = { id: 'x', answer: '1' };
    assert.deepEqual(await guard.respond({ ...on('pay'), challenge }), { allowed: false });
    await guard.reportFailure(on('climb'));
    assert.equal(last().detail, 'timeout');
  });

  it('covers rules, limiters and the ban check too', async () => {
    const rules = setup({ strategies: { get: never } as never });
    assert.deepEqual(await rules.guard.request(on('open')), { allowed: false });
    assert.equal(rules.last().detail, 'strategy_error');
    const bans = setup({ isBanned: never });
    assert.deepEqual(await bans.guard.request(on('open')), { allowed: false });
    assert.equal(bans.last().detail, 'timeout');
  });

  it('is one limit for the whole call, not one for each step', async () => {
    const real = memoryStorage();
    const slow = new Proxy(real, {
      get: (all, name: keyof StoragePort) => async (args: never) => {
        await sleep(25);
        return all[name](args);
      },
    });
    const { guard, last } = setup({ storage: slow });
    assert.deepEqual(await guard.request(on('pay')), { allowed: false });
    assert.equal(last().detail, 'timeout');
  });

  it('slow issuing never lets a challenged source skip the challenge', async () => {
    const { guard, last } = setup({}, { ...yes, issue: never });
    assert.deepEqual(await guard.request(on('climb')), { allowed: true });
    assert.deepEqual(await guard.request(on('climb')), { allowed: false });
    assert.equal(last().detail, 'timeout');
  });

  it('a slow check of the answer refuses, and gives no grant', async () => {
    const { guard } = setup({}, { ...yes, verify: never });
    const { challenge } = await guard.request(on('pay'));
    assert.ok(challenge);
    const answered = { ...challenge, answer: '1' };
    assert.deepEqual(await guard.respond({ ...on('pay'), challenge: answered }), {
      allowed: false,
    });
  });

  it('rejects a ban that may not have been set', async () => {
    const { guard, last } = setup({ storage: hangs });
    await assert.rejects(guard.ban({ signal: 'ip', value: '1' }), /longer than 40 ms/);
    assert.equal(last().detail, 'timeout');
  });

  it('leaves out the act of run, and calls that are quick enough', async () => {
    const { guard } = setup();
    const act = async () => {
      await sleep(80);
      return 'done';
    };
    assert.deepEqual(await guard.run({ ...on('open'), act }), { allowed: true, result: 'done' });
  });

  it('what fails after the time is up fails quietly', async () => {
    const late = new Proxy({} as StoragePort, {
      get: () => async () => {
        await sleep(60);
        throw new Error('too late to matter');
      },
    });
    const { guard, events } = setup({ storage: late });
    assert.equal(next(await guard.request(on('open'))), 'stop');
    await sleep(60);
    assert.equal(events.filter((e) => !e.step).length, 1, 'still one final event');
  });

  it('must be a sensible number', () => {
    for (const timeoutMs of [0, -1, NaN, Infinity, 2 ** 31, '5s'] as never[])
      assert.throws(() => setup({ timeoutMs }), /timeoutMs/);
    assert.doesNotThrow(() => setup({ timeoutMs: undefined }));
  });
});
