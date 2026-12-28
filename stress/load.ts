/**
 * Steady load for a while, then a look at what it left behind. The speeds depend on the machine,
 * so they are printed and never judged. Errors, broken promises and leaks fail the run.
 *
 *   STRESS_SECONDS=600 bun run stress:load
 *   STRESS_ONLY=postgres bun run stress:load
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { person, startFleet, times } from './fleet.js';
import { RIGHT } from './replica.js';
import type { Call, Outcome } from './replica.js';
import { countRecords, databases, kinds, prepare, readStressOnly } from './databases.js';
import type { Target } from './databases.js';
import { startRedis } from './redis.js';

const seconds = Number(process.env.STRESS_SECONDS ?? 20);
const size = Number(process.env.STRESS_REPLICAS ?? 4);
if (!(seconds > 0) || !Number.isInteger(size) || size < 1)
  throw new Error('STRESS_SECONDS and STRESS_REPLICAS must be above 0');
const PEOPLE = 50;
const LANES = 4;
const LEAK_BYTES = 50 * 1024 * 1024;

const kind = readStressOnly(['redis', ...kinds]) ?? 'redis';
async function openTarget(): Promise<{ target: Target; stop: () => Promise<unknown> }> {
  if (kind === 'redis') {
    const server = await startRedis();
    return {
      target: { kind, ports: [server.port], cluster: false },
      stop: () => server.stop(),
    };
  }
  const dir = kind === 'sqlite' ? mkdtempSync(join(tmpdir(), 'guard-stress-')) : undefined;
  const target = { kind, url: kind === 'sqlite' ? join(dir ?? '', 'guard.db') : databases[kind] };
  await prepare(target);
  return {
    target,
    stop: async () => {
      if (dir) rmSync(dir, { recursive: true, force: true });
    },
  };
}
const { target, stop } = await openTarget();
// Other tests may have left bans with no end in the same database.
const { forever: already } = await countRecords(target);
const fleet = await startFleet({ target, size });
const problems = new Set<string>();
const taken: Record<'request' | 'respond' | 'redeem', number[]> = {
  request: [],
  respond: [],
  redeem: [],
};
let calls = 0;

async function send(call: keyof typeof taken, batch: readonly Call[], expected: number) {
  const { outcomes, allowed, errors, said } = await fleet.send(batch);
  calls += outcomes.length;
  // Kept short, or a long run would measure its own notes.
  if (taken[call].length < 200_000) taken[call].push(...outcomes.map((o: Outcome) => o.ms));
  if (errors)
    problems.add(`${call}: storage errors, ${JSON.stringify(Object.assign({}, ...said))}`);
  if (allowed !== expected) problems.add(`${call}: ${allowed} allowed, not ${expected}`);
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

  const { all, forever } = await countRecords(target);
  if (forever > already) problems.add(`${forever - already} records never expire`);

  const at = (sorted: readonly number[], share: number) =>
    (sorted[Math.floor(sorted.length * share)] ?? 0).toFixed(1);
  console.log(
    `${kind}: ${size} replicas, ${seconds} s, ${Math.round(calls / seconds)} calls a second on this machine`,
  );
  for (const [call, spent] of Object.entries(taken)) {
    const sorted = spent.sort((a, b) => a - b);
    console.log(
      `${call.padEnd(8)} p50 ${at(sorted, 0.5)} ms   p95 ${at(sorted, 0.95)} ms   p99 ${at(sorted, 0.99)} ms`,
    );
  }
  console.log(
    `heap growth ${(grown / 1024 / 1024).toFixed(1)} MB, records left ${all}, all expiring: ${forever <= already}`,
  );
} finally {
  fleet.stop();
  await stop();
}
if (problems.size) {
  console.error([...problems].join('\n'));
  process.exitCode = 1;
}
