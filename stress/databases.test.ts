/** The databases other than Redis. Start them with compose.yml: see CONTRIBUTING.md */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import pg from 'pg';
import { storageContract } from '../src/testing/storage-contract.js';
import { staysCorrect } from './correct.js';
import { databases, openStore, prepare } from './databases.js';
import type { Target } from './databases.js';
import { person, startFleet } from './fleet.js';
import { until } from './redis.js';
import { RIGHT } from './replica.js';
import { startWire } from './wire.js';

const PROMPT_MS = 5_000;
const stop = async () => undefined;
const kinds = ['sqlite', 'postgres', 'mysql', 'mongodb', 'dynamodb'] as const;
const only = process.env.STRESS_ONLY;
// Otherwise a wrong name would look like a pass.
if (only && !kinds.some((kind) => kind === only))
  throw new Error(`STRESS_ONLY is one of ${kinds.join(', ')}`);

for (const kind of kinds.filter((k) => !only || k === only)) {
  if (kind === 'sqlite') {
    const dir = mkdtempSync(join(tmpdir(), 'guard-stress-'));
    after(() => rmSync(dir, { recursive: true, force: true }));
    const target: Target = { kind, url: join(dir, 'guard.db') };
    staysCorrect(kind, async () => {
      await prepare(target);
      return { target, stop };
    });
    continue;
  }
  const target = { kind, url: databases[kind] };
  await prepare(target);
  const stores = await Promise.all([1, 2].map(() => openStore({ target, timeoutMs: 10_000 })));
  after(() => Promise.all(stores.map((s) => s.close())));
  let next = 0;
  storageContract({ name: target.kind, open: () => stores[next++]!.storage });
  staysCorrect(target.kind, async () => ({ target, stop }));

  if (kind === 'postgres') {
    it('looks at a row without waiting for whoever is changing it', async () => {
      const [{ storage }] = stores as [(typeof stores)[number]];
      const id = `look-${Date.now()}`;
      const key = (name: string) => `test:{${id}}:${name}`;
      await storage.put({ key: key('ban') });
      const other = new pg.Client({ connectionString: target.url });
      await other.connect();
      try {
        await other.query('BEGIN');
        assert.equal(
          (await other.query('SELECT id FROM guard_state WHERE id = $1 FOR UPDATE', [id])).rows
            .length,
          1,
        );
        const keys = {
          ban: key('ban'),
          block: key('block'),
          protect: key('protect'),
          strikes: key('strikes'),
          wait: key('wait'),
          challenge: key('challenge'),
          ignored: key('ignored'),
          persisted: key('persisted'),
        };
        const started = performance.now();
        const { state } = await storage.judge({
          mode: 'check',
          keys,
          windows: [],
          ladder: [],
          burst: 0,
          burstMs: 1,
          persist: 0,
          persistMs: 1,
          memoryMs: 1,
        });
        assert.equal(state, 'ban');
        assert.ok(performance.now() - started < PROMPT_MS);
      } finally {
        await other.end();
      }
    });
  }

  describe(`when ${target.kind} goes away`, () => {
    let wire: Awaited<ReturnType<typeof startWire>>;
    let fleet: Awaited<ReturnType<typeof startFleet>>;
    before(async () => {
      const url = new URL(target.url);
      wire = await startWire({ host: url.hostname, port: Number(url.port) });
      url.port = String(wire.port);
      fleet = await startFleet({ target: { ...target, url: url.href }, size: 2, timeoutMs: 1_000 });
    });
    after(async () => {
      fleet?.stop();
      await wire?.stop();
    });

    const granted = async () => {
      const someone = person();
      const id = (await fleet.send([someone.request()])).results[0]?.challenge?.id;
      const { allowed, results } = await fleet.send([someone.respond(id, RIGHT)]);
      return { allowed, redeem: someone.redeem(results[0]?.grant) };
    };
    for (const how of ['cut', 'hang'] as const) {
      it(`refuses promptly after a ${how}, keeps the grant, and recovers`, async () => {
        const held = await granted();
        assert.equal(held.allowed, 1);
        wire[how]();
        const { allowed, outcomes } = await fleet.send([
          held.redeem,
          person().request(),
          person().redeem(),
        ]);
        assert.equal(allowed, 0);
        for (const { ms } of outcomes) assert.ok(ms < PROMPT_MS, `answered after ${ms} ms`);
        wire.mend();
        await until('the guard to recover', async () => (await granted()).allowed === 1);
        assert.equal((await fleet.send([held.redeem, held.redeem, held.redeem])).allowed, 1);
      });
    }
  });
}
