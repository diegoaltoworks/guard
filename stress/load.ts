/**
 * Steady load for a while, then a look at what it left behind. The speeds depend on the machine,
 * so they are printed and never judged. Errors, broken promises and leaks fail the run.
 *
 *   STRESS_SECONDS=600 bun run stress:load
 */
import { person, startFleet, times } from './fleet.js';
import { RIGHT } from './replica.js';
import type { Call, Outcome } from './replica.js';
import { startRedis } from './redis.js';

const seconds = Number(process.env.STRESS_SECONDS ?? 20);
const size = Number(process.env.STRESS_REPLICAS ?? 4);
if (!(seconds > 0) || !Number.isInteger(size) || size < 1)
  throw new Error('STRESS_SECONDS and STRESS_REPLICAS must be above 0');
const PEOPLE = 50;
const LANES = 4;
const LEAK_BYTES = 50 * 1024 * 1024;

const server = await startRedis();
const fleet = await startFleet({
  target: { kind: 'redis', ports: [server.port], cluster: false },
  size,
});
const problems = new Set<string>();
const taken: Record<'request' | 'respond' | 'redeem', number[]> = {
  request: [],
  respond: [],
  redeem: [],
};
let calls = 0;

async function send(kind: keyof typeof taken, batch: readonly Call[], expected: number) {
  const { outcomes, allowed, errors } = await fleet.send(batch);
  calls += outcomes.length;
  // Kept short, or a long run would measure its own notes.
  if (taken[kind].length < 200_000) taken[kind].push(...outcomes.map((o: Outcome) => o.ms));
  if (errors) problems.add(`${kind}: storage errors`);
  if (allowed !== expected) problems.add(`${kind}: ${allowed} allowed, not ${expected}`);
  return outcomes;
}
const heap = async () => (await fleet.send(times(size, () => ({ do: 'memory' })))).heapBytes;

async function lane(end: number) {
  while (Date.now() < end) {
    const people = times(PEOPLE, () => person());
    const ids = (
      await send(
        'request',
        people.map((p) => p.request()),
        0,
      )
    ).map((o) => o.result.challenge?.id);
    const grants = (
      await send(
        'respond',
        people.map((p, i) => p.respond(ids[i], RIGHT)),
        PEOPLE,
      )
    ).map((o) => o.result.grant);
    // Twice each, at once: only one of the two may act.
    await send(
      'redeem',
      [...people, ...people].map((p, i) => p.redeem(grants[i % PEOPLE])),
      PEOPLE,
    );
  }
}
const load = async (ms: number) => {
  const end = Date.now() + ms;
  await Promise.all(times(LANES, () => lane(end)));
};

try {
  // The first part fills caches and pools, so growth is measured from there.
  await load(seconds * 250);
  const before = await heap();
  await load(seconds * 750);
  const grown = (await heap()) - before;
  if (grown > LEAK_BYTES) problems.add(`a replica grew by ${Math.round(grown / 1024 / 1024)} MB`);

  let forever = 0;
  for await (const keys of server.admin.scanStream({ count: 1_000 }) as AsyncIterable<string[]>) {
    const pipeline = server.admin.pipeline();
    keys.forEach((key) => pipeline.pttl(key));
    for (const [, ttl] of (await pipeline.exec()) ?? []) if (ttl === -1) forever++;
  }
  if (forever) problems.add(`${forever} keys in Redis never expire`);

  const at = (sorted: readonly number[], share: number) =>
    (sorted[Math.floor(sorted.length * share)] ?? 0).toFixed(1);
  console.log(
    `${size} replicas, ${seconds} s, ${Math.round(calls / seconds)} calls a second on this machine`,
  );
  for (const [kind, all] of Object.entries(taken)) {
    const sorted = all.sort((a, b) => a - b);
    console.log(
      `${kind.padEnd(8)} p50 ${at(sorted, 0.5)} ms   p95 ${at(sorted, 0.95)} ms   p99 ${at(sorted, 0.99)} ms`,
    );
  }
  console.log(
    `heap growth ${(grown / 1024 / 1024).toFixed(1)} MB, keys left in Redis ${await server.admin.dbsize()}, all expiring: ${forever === 0}`,
  );
} finally {
  fleet.stop();
  await server.stop();
}
if (problems.size) {
  console.error([...problems].join('\n'));
  process.exitCode = 1;
}
