import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { JudgeInput, Judgement, StoragePort, Window } from '../ports/storage.js';

/**
 * Tests every promise in the storage port. Run it with `node --test`:
 *
 *   storageContract({ name: 'postgres', open: () => postgresStorage({ pool }) });
 *
 * For shared storage, return a different connection each time `open` is called,
 * so the parallel tests exercise real contention.
 */
export function storageContract({
  name,
  open,
}: {
  readonly name: string;
  readonly open: () => StoragePort;
}) {
  describe(`storage contract: ${name}`, () => {
    const a = open();
    const b = open();
    // An adapter that holds its own state is only shared through one instance.
    const pick = (shared: boolean, i: number) => (shared && i % 2 ? b : a);
    const newKey = () => `contract:{${randomUUID()}}:`;
    const input = (
      over: Partial<JudgeInput> = {},
      win: Partial<Window> = {},
      k = newKey(),
    ): JudgeInput => ({
      mode: 'request',
      keys: {
        ban: `${k}ban`,
        block: `${k}block`,
        protect: `${k}protect`,
        strikes: `${k}strikes`,
        wait: `${k}wait`,
        challenge: `${k}challenge`,
        ignored: `${k}ignored`,
        persisted: `${k}persisted`,
      },
      windows: [
        {
          key: `${k}w`,
          member: randomUUID(),
          windowMs: 60_000,
          max: 1,
          onHit: 'escalate',
          protectMs: 60_000,
          ...win,
        },
      ],
      ladder: [],
      burst: 0,
      burstMs: 60_000,
      persist: 0,
      persistMs: 60_000,
      memoryMs: 60_000,
      ...over,
    });
    const again = (i: JudgeInput, member: string = randomUUID()): JudgeInput => ({
      ...i,
      windows: i.windows.map((x) => ({ ...x, member })),
    });
    const state = async (i: JudgeInput) => (await a.judge(i)).state;
    const blocked = async (s: StoragePort, k: string) => {
      const i = input({ mode: 'check' }, {}, k);
      return (await s.judge({ ...i, keys: { ...i.keys, block: k } })).state === 'block';
    };
    const isShared = async () => {
      const k = newKey();
      await a.put({ key: k, ttlMs: 5_000 });
      return blocked(b, k);
    };
    const many = async <T>(
      n: number,
      work: (s: StoragePort) => Promise<T>,
    ): Promise<readonly T[]> => {
      const shared = await isShared();
      return Promise.all(Array.from({ length: n }, (_, x) => work(pick(shared, x))));
    };
    const count = (js: readonly Judgement[], s: Judgement['state']) =>
      js.filter((j) => j.state === s).length;

    /**
     * For lifetimes short enough to wait for. Each is a number of `unit`s, with at least one to
     * spare. If the store alone took longer than that, a failure says nothing, so it runs again with
     * longer ones. Any other failure is real.
     */
    const timed = async (
      test: (time: {
        readonly unit: number;
        readonly pass: (ms: number) => Promise<void>;
      }) => Promise<void>,
    ) => {
      for (let unit = 50; ; unit *= 4) {
        const started = performance.now();
        let passed = 0;
        try {
          await test({
            unit,
            pass: async (ms) => {
              passed += ms;
              await sleep(ms);
            },
          });
          return;
        } catch (error) {
          if (performance.now() - started - passed < unit || unit >= 800) throw error;
        }
      }
    };

    it('counting: parallel calls never exceed max', async () => {
      const i = input({}, { max: 7, onHit: 'wait' });
      const out = await many(60, (s) => s.judge(again(i)));
      assert.equal(count(out, 'ok'), 7);
      assert.equal(count(out, 'limited'), 53);
    });

    it('counting: a repeated member is not recounted', async () => {
      const i = input({}, { max: 2, onHit: 'wait' });
      for (const m of ['x', 'x', 'y', 'x']) assert.equal(await state(again(i, m)), 'ok');
      assert.equal(await state(again(i, 'z')), 'limited');
    });

    it('counting: a repeated member counts from when it was last seen', () =>
      timed(async ({ unit, pass }) => {
        const i = input({}, { max: 1, windowMs: 8 * unit, onHit: 'wait' });
        assert.equal(await state(again(i, 'x')), 'ok');
        await pass(5 * unit);
        assert.equal(await state(again(i, 'x')), 'ok');
        await pass(5 * unit);
        const j = await a.judge(again(i, 'y'));
        assert.equal(j.state, 'limited', 'x was seen again within the window');
        assert.ok(j.retryMs > 0 && j.retryMs < 4 * unit, 'and frees its place that much later');
      }));

    it('counting: wait says when the window frees up', () =>
      timed(async ({ unit, pass }) => {
        const i = input({}, { windowMs: 4 * unit, onHit: 'wait' });
        await a.judge(i);
        const j = await a.judge(again(i));
        assert.ok(j.retryMs > 0 && j.retryMs <= 4 * unit);
        await pass(j.retryMs + unit);
        assert.equal(await state(again(i)), 'ok');
      }));

    it('ladder: climbs one step per strike and repeats the last', () =>
      timed(async ({ unit, pass }) => {
        const i = input({
          ladder: [
            { kind: 'wait', ms: 2 * unit },
            { kind: 'block', ms: 3 * unit },
          ],
        });
        assert.equal(await state(i), 'ok');
        for (const [kind, ms] of [
          ['wait', 2 * unit],
          ['block', 3 * unit],
          ['block', 3 * unit],
        ] as const) {
          const j = await a.judge(again(i));
          assert.deepEqual([j.state, j.started, j.retryMs], [kind, true, ms]);
          const active = await a.judge(again(i));
          assert.deepEqual([active.state, active.started], [kind, false]);
          await pass(ms + unit);
          assert.equal(await state(again(i)), 'ok', 'waiting as told earns another go');
        }
      }));

    it('ladder: with no steps, nobody is ever penalised', async () => {
      const i = input({ ladder: [] }, { max: 1, onHit: 'escalate' });
      for (const mode of ['request', 'request', 'strike', 'exhausted', 'failure'] as const) {
        const j = await a.judge(again({ ...i, mode }));
        assert.deepEqual([j.state, j.started, j.retryMs], ['ok', false, 0], mode);
      }
      assert.equal(await state({ ...i, mode: 'check' }), 'ok');
    });

    it('ladder: challenge holds until its key is removed, then ban never ends', async () => {
      const i = input({
        ladder: [
          { kind: 'challenge', ms: 0 },
          { kind: 'ban', ms: 0 },
        ],
      });
      await a.judge(i);
      assert.equal(await state(again(i)), 'challenge');
      assert.equal(await state(again(i)), 'challenge');
      await a.remove({ keys: [i.keys.challenge, i.keys.ignored] });
      assert.equal(await state(again(i)), 'ok');
      assert.equal(await state(again(i)), 'ban');
      assert.equal(await state({ ...i, mode: 'check' }), 'ban');
      await a.remove({ keys: [i.keys.ban] });
      assert.equal(await state({ ...i, mode: 'check' }), 'ok');
    });

    it('ladder: a parallel burst adds one strike, or jumps once if burst is set', async () => {
      const ladder = [
        { kind: 'wait' as const, ms: 5_000 },
        { kind: 'challenge' as const, ms: 0 },
        { kind: 'block' as const, ms: 9_000 },
      ];
      const calm = input({ ladder });
      const out = await many(50, (s) => s.judge(again(calm)));
      assert.deepEqual([count(out, 'ok'), count(out, 'wait')], [1, 49]);
      assert.equal(out.filter((j) => j.started).length, 1);

      const angry = input({ ladder, burst: 20 });
      const hits = await many(50, (s) => s.judge(again(angry)));
      const jumps = hits.filter((j) => j.burst);
      assert.equal(jumps.length, 1);
      assert.deepEqual([jumps[0]?.state, jumps[0]?.retryMs], ['block', 9_000]);
      assert.deepEqual([count(hits, 'ok'), count(hits, 'wait'), count(hits, 'block')], [1, 20, 29]);
    });

    it('strike: works without counting, once per active penalty', async () => {
      const i = input({
        mode: 'strike',
        windows: [],
        ladder: [
          { kind: 'wait', ms: 5_000 },
          { kind: 'ban', ms: 0 },
        ],
      });
      const out = await many(10, (s) => s.judge(i));
      assert.equal(count(out, 'wait'), 10);
      assert.equal(out.filter((j) => j.started).length, 1);
    });

    it('exhausted: fails an active challenge, but not an active wait', async () => {
      const ladder = [
        { kind: 'challenge' as const, ms: 0 },
        { kind: 'wait' as const, ms: 5_000 },
        { kind: 'ban' as const, ms: 0 },
      ];
      const i = input({ mode: 'exhausted', windows: [], ladder });
      assert.deepEqual(
        [await state(i), await state(i), await state(i)],
        ['challenge', 'wait', 'wait'],
      );
    });

    it('persist: requests that ignore a challenge strike once, even in parallel', async () => {
      const ladder = [
        { kind: 'challenge' as const, ms: 0 },
        { kind: 'block' as const, ms: 9_000 },
      ];
      const i = input({ ladder, persist: 10 });
      await a.judge(i);
      assert.equal(await state(again(i)), 'challenge');
      const out = await many(30, (s) => s.judge(again(i)));
      assert.deepEqual([count(out, 'challenge'), count(out, 'block')], [9, 21]);
      assert.equal(out.filter((j) => j.started).length, 1);
    });

    it('peek: reports a penalty without changing anything', async () => {
      const i = input({
        mode: 'strike',
        windows: [],
        burst: 3,
        persist: 3,
        ladder: [
          { kind: 'challenge', ms: 0 },
          { kind: 'ban', ms: 0 },
        ],
      });
      const peek = { ...i, mode: 'peek' as const };
      assert.equal(await state(peek), 'ok');
      await a.judge(i);
      for (let n = 0; n < 6; n++) assert.equal(await state(peek), 'challenge');
    });

    it('strike: strikes are forgotten after memoryMs', async () => {
      const i = input({
        mode: 'strike',
        windows: [],
        memoryMs: 120,
        ladder: [
          { kind: 'wait', ms: 40 },
          { kind: 'ban', ms: 0 },
        ],
      });
      assert.equal(await state(i), 'wait');
      await sleep(170);
      assert.equal(await state(i), 'wait');
    });

    it('failure: acts on the failure that reaches max, then starts again', () =>
      timed(async ({ unit, pass }) => {
        const i = input({ mode: 'failure' }, { max: 3, onHit: 'protect', protectMs: 3 * unit });
        assert.deepEqual(
          [await state(again(i)), await state(again(i)), await state(again(i))],
          ['ok', 'ok', 'protect'],
        );
        const seen = await a.judge({ ...i, mode: 'request', windows: [] });
        assert.deepEqual([seen.state, seen.protected], ['ok', true]);
        assert.equal(await state(again(i)), 'ok');
        await pass(4 * unit);
        assert.equal((await a.judge({ ...i, mode: 'request', windows: [] })).protected, false);
        const e = input({ mode: 'failure', ladder: [{ kind: 'block', ms: 5_000 }] });
        assert.equal(await state(e), 'block');
      }));

    it('protect: does not refuse while counting requests', async () => {
      const i = input({}, { onHit: 'protect' });
      assert.equal((await a.judge(i)).protected, false);
      const j = await a.judge(again(i));
      assert.deepEqual([j.state, j.protected], ['ok', true]);
    });

    it('flags: put, expiry and remove', () =>
      timed(async ({ unit, pass }) => {
        const k = newKey();
        await a.put({ key: `${k}forever` });
        await a.put({ key: `${k}brief`, ttlMs: 2 * unit });
        assert.deepEqual(
          [
            await blocked(a, `${k}forever`),
            await blocked(a, `${k}brief`),
            await blocked(a, `${k}none`),
          ],
          [true, true, false],
        );
        await pass(3 * unit);
        await a.remove({ keys: [`${k}forever`, `${k}none`] });
        assert.deepEqual(
          [await blocked(a, `${k}forever`), await blocked(a, `${k}brief`)],
          [false, false],
        );
      }));

    it('uncount: gives the place back, and only that one', async () => {
      const i = input({}, { onHit: 'wait', member: 'me' });
      const key = i.windows[0]?.key ?? '';
      await a.judge(i);
      await a.uncount({ key, member: 'someone else' });
      assert.equal(await state(again(i)), 'limited');
      await a.uncount({ key, member: 'me' });
      assert.equal(await state(again(i)), 'ok');
      await a.uncount({ key: `${key}none`, member: 'me' });
    });

    it('challenge: knows what it is for', async () => {
      const k = newKey();
      assert.equal(await a.challengeIntent({ key: `${k}c` }), null);
      await a.createChallenge({ key: `${k}c`, intentHash: 'A', ttlMs: 5_000 });
      assert.equal(await a.challengeIntent({ key: `${k}c` }), 'A');
      assert.deepEqual(await a.tryChallenge({ key: `${k}c`, intentHash: 'B', maxTries: 1 }), {
        state: 'changed',
      });
      assert.deepEqual(
        await a.tryChallenge({ key: `${k}c`, intentHash: 'A', maxTries: 1 }),
        { state: 'ok', last: true, issued: false },
        'the wrong intent used no try',
      );
      assert.deepEqual(await a.tryChallenge({ key: `${k}c`, intentHash: 'A', maxTries: 1 }), {
        state: 'exhausted',
      });
      assert.deepEqual(
        await a.tryChallenge({ key: `${k}c`, intentHash: 'A', maxTries: 2 }),
        { state: 'ok', last: true, issued: false },
        'an exhausted try is not counted',
      );
      await a.remove({ keys: [`${k}c`] });
      assert.deepEqual(await a.tryChallenge({ key: `${k}c`, intentHash: 'A', maxTries: 1 }), {
        state: 'missing',
      });
      assert.equal(
        await a.passChallenge({ key: `${k}c`, grantKey: `${k}g`, grantMs: 5_000 }),
        false,
      );
    });

    it('challenge: knows whether it was issued, and marking it changes nothing else', () =>
      timed(async ({ unit, pass }) => {
        const k = newKey();
        const attempt = () => a.tryChallenge({ key: `${k}c`, intentHash: 'A', maxTries: 3 });
        await a.markIssued({ key: `${k}c` });
        assert.equal(await a.challengeIntent({ key: `${k}c` }), null, 'marking never creates one');
        await a.createChallenge({ key: `${k}c`, intentHash: 'A', ttlMs: 3 * unit });
        assert.deepEqual(await attempt(), { state: 'ok', last: false, issued: false });
        await a.markIssued({ key: `${k}c` });
        assert.deepEqual(await attempt(), { state: 'ok', last: false, issued: true });
        assert.deepEqual(await attempt(), { state: 'ok', last: true, issued: true });
        await pass(4 * unit);
        assert.deepEqual(await attempt(), { state: 'missing' }, 'it still expires on time');
      }));

    it('challenge: only one parallel pass wins', async () => {
      const k = newKey();
      await a.createChallenge({ key: `${k}c`, intentHash: 'A', ttlMs: 5_000 });
      assert.equal(await a.grantAge({ key: `${k}g`, intentHash: 'A' }), null);
      const out = await many(20, (s) =>
        s.passChallenge({ key: `${k}c`, grantKey: `${k}g`, grantMs: 5_000 }),
      );
      assert.equal(out.filter(Boolean).length, 1);
      assert.deepEqual(await a.tryChallenge({ key: `${k}c`, intentHash: 'A', maxTries: 5 }), {
        state: 'missing',
      });
      const age = await a.grantAge({ key: `${k}g`, intentHash: 'A' });
      assert.ok(age !== null && age >= 0 && age < 5_000);
      assert.equal(await a.grantAge({ key: `${k}g`, intentHash: 'B' }), null);
    });

    it('grant: expires', () =>
      timed(async ({ unit, pass }) => {
        const k = newKey();
        const grant = { key: `${k}g`, intentHash: 'A' };
        await a.createChallenge({ key: `${k}c`, intentHash: 'A', ttlMs: 60_000 });
        await a.passChallenge({ key: `${k}c`, grantKey: grant.key, grantMs: 2 * unit });
        assert.notEqual(await a.grantAge(grant), null);
        await pass(3 * unit);
        assert.equal(await a.grantAge(grant), null);
      }));

    it('challenge: parallel tries never exceed the limit', async () => {
      const k = newKey();
      await a.createChallenge({ key: `${k}c`, intentHash: 'A', ttlMs: 5_000 });
      const out = await many(20, (s) =>
        s.tryChallenge({ key: `${k}c`, intentHash: 'A', maxTries: 3 }),
      );
      const ok = out.filter((r) => r.state === 'ok');
      assert.equal(ok.length, 3);
      assert.equal(ok.filter((r) => r.last).length, 1);
      assert.equal(out.filter((r) => r.state === 'exhausted').length, 17);
    });

    it('grant: only one parallel redeem wins, and not when too old', async () => {
      const k = newKey();
      assert.equal(await a.redeemGrant({ key: `${k}g`, intentHash: 'A', maxAgeMs: 1_000 }), false);
      const grant = async () => {
        await a.createChallenge({ key: `${k}c`, intentHash: 'A', ttlMs: 5_000 });
        assert.equal(
          await a.passChallenge({ key: `${k}c`, grantKey: `${k}g`, grantMs: 5_000 }),
          true,
        );
      };
      await grant();
      assert.equal(await a.redeemGrant({ key: `${k}g`, intentHash: 'B', maxAgeMs: 1_000 }), false);
      const out = await many(20, (s) =>
        s.redeemGrant({ key: `${k}g`, intentHash: 'A', maxAgeMs: 1_000 }),
      );
      assert.equal(out.filter(Boolean).length, 1);
      assert.equal(await a.grantAge({ key: `${k}g`, intentHash: 'A' }), null);
      await grant();
      await sleep(80);
      assert.equal(await a.redeemGrant({ key: `${k}g`, intentHash: 'A', maxAgeMs: 40 }), false);
      assert.equal(await a.redeemGrant({ key: `${k}g`, intentHash: 'A', maxAgeMs: 5_000 }), true);
    });

    it('grant: one made without a challenge works in the same way', async () => {
      const k = newKey();
      const grant = { key: `${k}g`, intentHash: 'A' };
      await a.createGrant({ ...grant, ttlMs: 5_000 });
      const age = await a.grantAge(grant);
      assert.ok(age !== null && age >= 0 && age < 5_000);
      assert.equal(await a.redeemGrant({ ...grant, intentHash: 'B', maxAgeMs: 5_000 }), false);
      const out = await many(20, (s) => s.redeemGrant({ ...grant, maxAgeMs: 5_000 }));
      assert.equal(out.filter(Boolean).length, 1);
      await a.createGrant({ ...grant, ttlMs: 60 });
      await sleep(100);
      assert.equal(await a.grantAge(grant), null);
      assert.equal(await a.redeemGrant({ ...grant, maxAgeMs: 5_000 }), false);
    });

    it('challenge: expires', async () => {
      const k = newKey();
      await a.createChallenge({ key: `${k}c`, intentHash: 'A', ttlMs: 60 });
      await sleep(100);
      assert.deepEqual(await a.tryChallenge({ key: `${k}c`, intentHash: 'A', maxTries: 3 }), {
        state: 'missing',
      });
      assert.equal(await a.challengeIntent({ key: `${k}c` }), null);
      assert.equal(await a.passChallenge({ key: `${k}c`, grantKey: `${k}g`, grantMs: 100 }), false);
    });
  });
}
