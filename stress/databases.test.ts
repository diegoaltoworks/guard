/** The databases other than Redis. Start them with compose.yml: see CONTRIBUTING.md */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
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
if (only && !kinds.some((kind) => kind === only)) throw new Error(`STRESS_ONLY is one of ${kinds.join(', ')}`);

for (const kind of kinds.filter((k) => !only || k === only)) {
  if (kind === 'sqlite') {
    const dir = mkdtempSync(join(tmpdir(), 'guard-stress-'));
    after(() => rmSync(dir, { recursive: true, force: true }));
    const target: Target = { kind, url: join(dir, 'guard.db') };
    staysCorrect(kind, async () => { await prepare(target); return { target, stop }; });
    continue;
  }
  const target = { kind, url: databases[kind] };
  await prepare(target);
  const stores = await Promise.all([1, 2].map(() => openStore({ target, timeoutMs: 10_000 })));
  after(() => Promise.all(stores.map((s) => s.close())));
  let next = 0;
  storageContract({ name: target.kind, open: () => stores[next++]!.storage });
  staysCorrect(target.kind, async () => ({ target, stop }));

  describe(`when ${target.kind} goes away`, () => {
    let wire: Awaited<ReturnType<typeof startWire>>;
    let fleet: Awaited<ReturnType<typeof startFleet>>;
    before(async () => {
      const url = new URL(target.url);
      wire = await startWire({ host: url.hostname, port: Number(url.port) });
      url.port = String(wire.port);
      fleet = await startFleet({ target: { ...target, url: url.href }, size: 2, timeoutMs: 1_000 });
    });
    after(async () => { fleet?.stop(); await wire?.stop(); });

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
        const { allowed, outcomes } = await fleet.send([held.redeem, person().request(), person().redeem()]);
        assert.equal(allowed, 0);
        for (const { ms } of outcomes) assert.ok(ms < PROMPT_MS, `answered after ${ms} ms`);
        wire.mend();
        await until('the guard to recover', async () => (await granted()).allowed === 1);
        assert.equal((await fleet.send([held.redeem, held.redeem, held.redeem])).allowed, 1);
      });
    }
  });
}
