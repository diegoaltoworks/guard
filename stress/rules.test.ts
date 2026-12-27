/**
 * The judging rules exist twice: in Lua for Redis, and in TypeScript for every other store. This
 * sends the same random calls to both, and they must always agree. A failure prints the seed and
 * the calls. Set RULES_SEED to run it again, and RULES_SEQUENCES to run more.
 */
import assert from 'node:assert/strict';
import { after, before, it } from 'node:test';
import { Redis } from 'ioredis';
import { memoryStorage } from '../src/adapters/memory.js';
import { fromIoredis, redisStorage } from '../src/adapters/redis.js';
import type { JudgeInput, Judgement, LadderStep, StoragePort } from '../src/ports/storage.js';
import { startRedis } from './redis.js';
import type { Server } from './redis.js';

const SEED = Number(process.env['RULES_SEED'] ?? Date.now() % 1_000_000);
const SEQUENCES = Number(process.env['RULES_SEQUENCES'] ?? 4_000);
const CALLS = 30;
const TOGETHER = 100;
/** Long enough that nothing expires during a run. Expiry has tests of its own in the contract. */
const LONG = 3_600_000;
/** The two clocks are read at different moments. */
const CLOCKS_MS = 5_000;

/** The same numbers for the same seed. */
function randomFrom(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const upTo = (n: number) => Math.floor(next() * n);
  return { upTo, pick: <T>(from: readonly T[]): T => from[upTo(from.length)]! };
}
type Random = ReturnType<typeof randomFrom>;

const MODES = ['check', 'peek', 'request', 'request', 'strike', 'exhausted', 'failure'] as const;
const STEPS: readonly LadderStep[] = [
  { kind: 'wait', ms: LONG },
  { kind: 'challenge', ms: 0 },
  { kind: 'block', ms: LONG },
  { kind: 'ban', ms: LONG },
  { kind: 'ban', ms: 0 },
];
const many = <T>(n: number, make: (i: number) => T) => Array.from({ length: n }, (_, i) => make(i));

/** One subject with fixed rules, and what happens to it. */
function sequence(random: Random, name: string) {
  const at = (suffix: string) => `rules:{${name}}:${suffix}`;
  const keys: JudgeInput['keys'] = {
    ban: at('ban'),
    block: at('block'),
    protect: at('protect'),
    strikes: at('strikes'),
    wait: at('wait'),
    challenge: at('challenge'),
    ignored: at('ignored'),
    persisted: at('persisted'),
  };
  const rules = {
    keys,
    ladder: many(random.upTo(4), () => random.pick(STEPS)),
    burst: random.pick([0, 2, 4]),
    burstMs: LONG,
    persist: random.pick([0, 2, 3]),
    persistMs: LONG,
    memoryMs: LONG,
  };
  const windows = many(random.upTo(4), (i) => ({
    key: at(`w${i}`),
    windowMs: LONG,
    max: 1 + random.upTo(3),
    onHit: random.pick(['wait', 'escalate', 'protect'] as const),
    protectMs: LONG,
  }));
  return many(CALLS, () => {
    if (random.upTo(8) === 0) return { remove: random.pick(Object.values(keys)) };
    const judge: JudgeInput = {
      ...rules,
      mode: random.pick(MODES),
      windows: windows.map((w) => ({ ...w, member: `m${random.upTo(5)}` })),
    };
    return { judge };
  });
}
type Call = ReturnType<typeof sequence>[number];

async function answerTo(storage: StoragePort, call: Call): Promise<Judgement | undefined> {
  if (call.judge) return storage.judge(call.judge);
  return void (await storage.remove({ keys: [call.remove] }));
}
const withoutTime = (j: Judgement | undefined) => j && { ...j, retryMs: j.retryMs > 0 };

let server: Server;
let client: Redis;
before(async () => {
  server = await startRedis();
  client = new Redis(server.port);
});
after(async () => {
  client.disconnect();
  await server.stop();
});

it(`Redis and TypeScript judge alike (seed ${SEED})`, async () => {
  const redis = redisStorage({ run: fromIoredis({ client }) });
  const memory = memoryStorage();
  const random = randomFrom(SEED);
  const seen = new Set<string>();

  const follow = async (calls: readonly Call[]) => {
    for (const [i, call] of calls.entries()) {
      const [expected, actual] = await Promise.all([answerTo(memory, call), answerTo(redis, call)]);
      const story = () => `seed ${SEED}: ${JSON.stringify(calls.slice(0, i + 1))}`;
      assert.deepEqual(withoutTime(actual), withoutTime(expected), story());
      const apart = Math.abs((actual?.retryMs ?? 0) - (expected?.retryMs ?? 0));
      assert.ok(apart < CLOCKS_MS, story());
      if (expected) seen.add(expected.state);
    }
  };
  for (let done = 0; done < SEQUENCES; done += TOGETHER)
    await Promise.all(many(TOGETHER, (i) => follow(sequence(random, `${done + i}`))));

  const every = ['ban', 'block', 'challenge', 'limited', 'ok', 'protect', 'wait'];
  assert.deepEqual([...seen].sort(), every, 'the calls reached every state');
});
