/** Redis pauses, dies, fills up and fails over. A sensitive action must refuse, never slip through. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';
import { person, startFleet, times } from './fleet.js';
import type { Fleet } from './fleet.js';
import { RIGHT } from './replica.js';
import type { Call } from './replica.js';
import { startCluster, startRedis, until } from './redis.js';

/** Far above the storage timeout, and far below a caller waiting for a stuck server. */
const PROMPT_MS = 5_000;
const quick = { size: 2, timeoutMs: 500 } as const;
const lenient = (): Call => ({ do: 'request', action: 'lenient', signals: { ip: randomUUID() } });

async function one(t: TestContext, ...settings: string[]) {
  const server = await startRedis(...settings);
  t.after(() => server.stop());
  const fleet = await startFleet({
    target: { kind: 'redis', ports: [server.port], cluster: false },
    ...quick,
  });
  t.after(() => fleet.stop());
  return { server, fleet };
}

const madeUp = () => ({ id: `${randomUUID()}.${randomUUID()}` });

/** Somebody who has answered, and may now act once. */
async function granted(fleet: Fleet) {
  const someone = person();
  const id = (await fleet.send([someone.request()])).results[0]?.challenge?.id;
  const { allowed, results } = await fleet.send([someone.respond(id, RIGHT)]);
  assert.equal(allowed, 1);
  return someone.redeem(results[0]?.grant);
}
const works = async (fleet: Fleet) => (await fleet.send([await granted(fleet)])).allowed === 1;

/** What every outage has in common, whatever caused it. */
async function refusesWhatMatters(fleet: Fleet, held: Call) {
  const someone = person();
  const { outcomes, allowed } = await fleet.send([
    held,
    someone.request(),
    someone.respond(randomUUID(), RIGHT),
    someone.redeem(),
  ]);
  assert.equal(allowed, 0);
  for (const { ms } of outcomes) assert.ok(ms < PROMPT_MS, `answered after ${ms} ms`);
}

describe('when Redis fails', () => {
  it('answers promptly while Redis hangs, and recovers', async (t) => {
    const { server, fleet } = await one(t);
    const held = await granted(fleet);
    server.pause();
    await refusesWhatMatters(fleet, held);
    const open = await fleet.send(times(20, lenient));
    assert.equal(open.allowed, 20, 'an action that chose to stay open does');
    assert.ok(open.outcomes.every((o) => o.ms < PROMPT_MS));
    server.resume();
    await until('the guard to recover', () => works(fleet));
  });

  it('keeps bans and used grants through a crash, when Redis writes to disk', async (t) => {
    const { server, fleet } = await one(t, '--appendonly', 'yes', '--appendfsync', 'always');
    const ip = randomUUID();
    await fleet.send([{ do: 'ban', signals: { ip } }]);
    const [used, unused] = [await granted(fleet), await granted(fleet)];
    assert.equal((await fleet.send([used])).allowed, 1);
    await server.kill();
    await refusesWhatMatters(fleet, unused);
    assert.equal((await fleet.send([lenient()])).allowed, 1);
    await server.restart();
    await until('the guard to recover', () => works(fleet));
    assert.equal(
      (await fleet.send([used, { do: 'request', action: 'read', signals: { ip } }])).allowed,
      0,
    );
    assert.equal((await fleet.send(times(50, () => unused))).allowed, 1);
  });

  it('refuses when Redis is full, and forgets no ban', async (t) => {
    const { server, fleet } = await one(t);
    const ip = randomUUID();
    await fleet.send([{ do: 'ban', signals: { ip } }]);
    await server.admin.config('SET', 'maxmemory', '1');
    const { allowed, errors } = await fleet.send(times(50, () => person().request()));
    assert.equal(allowed, 0);
    assert.ok(errors > 0, 'and it says why');
    assert.equal(
      (await fleet.send([{ do: 'request', action: 'read', signals: { ip } }])).allowed,
      0,
    );
    await server.admin.config('SET', 'maxmemory', '0');
    await until('the guard to recover', () => works(fleet));
  });

  it('starts while Redis is down, and works once it is back', async (t) => {
    const server = await startRedis();
    t.after(() => server.stop());
    await server.kill();
    const fleet = await startFleet({
      target: { kind: 'redis', ports: [server.port], cluster: false },
      ...quick,
    });
    t.after(() => fleet.stop());
    await refusesWhatMatters(fleet, person().redeem(madeUp()));
    await server.restart();
    await until('the guard to recover', () => works(fleet));
  });
});

describe('when Redis fails over to a replica', () => {
  async function pair(t: TestContext) {
    const { server: primary, fleet } = await one(t);
    const replica = await startRedis('--replicaof', `127.0.0.1 ${primary.port}`);
    t.after(() => replica.stop());
    await until('the replica to sync', async () =>
      (await replica.admin.info('replication')).includes('master_link_status:up'),
    );
    const promote = async () => {
      await primary.kill();
      await replica.admin.replicaof('NO', 'ONE');
      const next = await startFleet({
        target: { kind: 'redis', ports: [replica.port], cluster: false },
        ...quick,
      });
      t.after(() => next.stop());
      return next;
    };
    return { primary, replica, fleet, promote };
  }

  it('keeps everything the replica had heard', async (t) => {
    const { primary, fleet, promote } = await pair(t);
    const ip = randomUUID();
    await fleet.send([{ do: 'ban', signals: { ip } }]);
    const used = await granted(fleet);
    assert.equal((await fleet.send([used])).allowed, 1);
    const written = Number(
      /master_repl_offset:(\d+)/.exec(await primary.admin.info('replication'))?.[1],
    );
    await until(
      'the replica to catch up',
      async () =>
        Number(/slave0:.*offset=(\d+)/.exec(await primary.admin.info('replication'))?.[1]) >=
        written,
    );
    const next = await promote();
    assert.equal(
      (await next.send([used, { do: 'request', action: 'read', signals: { ip } }])).allowed,
      0,
    );
    assert.ok(await works(next));
  });

  // A limit of Redis, not a promise. SECURITY.md tells people to plan for it, so it must stay true or be reworded.
  it('can bring back a used grant that the replica had not heard about', async (t) => {
    const { replica, fleet, promote } = await pair(t);
    const used = await granted(fleet);
    await until(
      'the grant to arrive',
      async () => (await replica.admin.keys('*:grant:*')).length === 1,
    );
    await replica.admin.replicaof('NO', 'ONE');
    assert.equal((await fleet.send([used])).allowed, 1);
    const next = await promote();
    assert.equal((await next.send([used])).allowed, 1);
  });

  it('lets nothing through without a grant while a cluster fails over', async (t) => {
    const cluster = await startCluster();
    t.after(() => cluster.stop());
    const [lost, ...rest] = cluster.servers;
    const fleet = await startFleet({
      target: { kind: 'redis', ports: cluster.servers.map((s) => s.port), cluster: true },
      ...quick,
    });
    t.after(() => fleet.stop());
    await lost!.kill();
    let errors = 0;
    let over = false;
    const recovered = cluster.ready(rest).finally(() => {
      over = true;
    });
    while (!over) {
      const {
        allowed,
        errors: failed,
        outcomes,
      } = await fleet.send(
        times(60, (i) => (i % 2 ? person().request() : person().redeem(madeUp()))),
      );
      assert.equal(allowed, 0);
      assert.ok(outcomes.every((o) => o.ms < PROMPT_MS));
      errors += failed;
    }
    await recovered;
    assert.ok(errors > 0, 'the outage was felt');
    await until('every slot to answer again', async () =>
      (await Promise.all(times(30, () => works(fleet)))).every(Boolean),
    );
  });
});
