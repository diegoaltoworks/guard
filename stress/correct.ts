/** Many callers and several replicas: no promise may bend because two things happened at once. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { person, startFleet, times } from './fleet.js';
import type { Fleet } from './fleet.js';
import { RIGHT } from './replica.js';
import type { Call } from './replica.js';
import type { Target } from './databases.js';

/** Runs every promise against one kind of store. */
export function staysCorrect(
  name: string,
  open: () => Promise<{ target: Target; stop: () => Promise<unknown> }>,
) {
  describe(`several replicas sharing ${name}`, () => {
    let fleet: Fleet;
    let stop: () => Promise<unknown> = async () => undefined;
    before(async () => {
      const store = await open();
      stop = store.stop;
      fleet = await startFleet({ target: store.target });
    });
    after(async () => {
      fleet?.stop();
      await stop();
    });

    /** An error refuses too, so without this a broken run could look like a strict one. */
    const send = async (calls: readonly Call[]) => {
      const report = await fleet.send(calls);
      assert.equal(
        report.errors,
        0,
        `${report.errors} failed. The store said: ${JSON.stringify(report.said)}`,
      );
      return report;
    };

    it('lets through exactly as many as a limit allows', async () => {
      const ip = randomUUID();
      const { allowed } = await send(
        times(1_000, () => ({ do: 'request', action: 'read', signals: { ip } })),
      );
      assert.equal(allowed, 50);
    });

    it('keeps many limits apart', async () => {
      const ips = times(20, () => randomUUID());
      const { results } = await send(
        times(2_000, (i) => ({ do: 'request', action: 'read', signals: { ip: ips[i % 20] } })),
      );
      for (const n of ips.keys())
        assert.equal(results.filter((r, i) => i % 20 === n && r.allowed).length, 50);
    });

    it('keeps one limit for everyone', async () => {
      const { allowed } = await send(
        times(1_000, () => ({ do: 'request', action: 'everyone', signals: { ip: randomUUID() } })),
      );
      assert.equal(allowed, 200);
    });

    it('counts different subjects once each', async () => {
      const device = randomUUID();
      const { results } = await send(
        times(1_000, (i) => ({
          do: 'request',
          action: 'browse',
          subject: `s${i % 20}`,
          signals: { device },
        })),
      );
      assert.equal(new Set(results.flatMap((r, i) => (r.allowed ? [i % 20] : []))).size, 5);
    });

    it('blocks a source once it goes over, on every replica', async () => {
      const ip = randomUUID();
      const call: Call = { do: 'request', action: 'climb', signals: { ip } };
      assert.equal((await send(times(1_000, () => call))).allowed, 10);
      assert.equal((await send(times(fleet.size, () => call))).allowed, 0);
    });

    it('applies a ban everywhere at once', async () => {
      const ip = randomUUID();
      await fleet.sendTo(0, [{ do: 'ban', signals: { ip } }]);
      const { allowed } = await send(
        times(100, () => ({ do: 'request', action: 'read', signals: { ip } })),
      );
      assert.equal(allowed, 0);
    });

    it('sends no more challenges for one subject than allowed', async () => {
      const subject = randomUUID();
      const { sent } = await send(
        times(400, () => ({
          do: 'request',
          action: 'change',
          subject,
          signals: { ip: randomUUID() },
        })),
      );
      assert.equal(sent, 5);
    });

    it('gives one source only its share of them', async () => {
      const someone = person();
      assert.equal((await send(times(400, someone.request))).sent, 3);
    });

    it('checks no more answers than there are tries', async () => {
      const someone = person();
      const id = (await send([someone.request()])).results[0]?.challenge?.id;
      const guesses = await send(times(400, (i) => someone.respond(id, `guess ${i}`)));
      assert.equal(guesses.checked, 5);
      assert.equal(guesses.allowed, 0);
      assert.equal(
        (await send([someone.respond(id, RIGHT), someone.redeem()])).allowed,
        0,
        'too late',
      );
    });

    it('accepts one right answer once, and one redeem', async () => {
      const someone = person();
      const id = (await send([someone.request()])).results[0]?.challenge?.id;
      const answered = await send(times(400, () => someone.respond(id, RIGHT)));
      assert.equal(answered.allowed, 1);
      const grant = answered.results.find((r) => r.grant)?.grant;
      assert.equal((await send(times(400, () => someone.redeem(grant)))).allowed, 1);
    });

    it('redeems the grant of an open request once, and never goes without', async () => {
      const visit = (subject: string) => ({ action: 'visit', subject, signals: { ip: subject } });
      const subjects = times(100, () => randomUUID());
      const asked = await send(subjects.map((s) => ({ do: 'request', ...visit(s) })));
      assert.equal(asked.allowed, 100);
      const { results } = await send(
        times(400, (i) => ({
          do: 'redeem',
          ...visit(subjects[i % 100]!),
          grant: asked.results[i % 100]?.grant,
        })),
      );
      for (const n of subjects.keys())
        assert.equal(results.filter((r, i) => i % 100 === n && r.allowed).length, 1);
      const without = await send(subjects.map((s) => ({ do: 'redeem', ...visit(s) })));
      assert.equal(without.allowed, 0);
    });

    it('counts a challenged source towards a shared limit only when it passes, and never past it', async () => {
      const ip = randomUUID();
      const ask = (signals: { ip: string }, subject: string = randomUUID()): Call => ({
        do: 'request',
        action: 'capped',
        subject,
        signals,
      });
      assert.equal((await send([ask({ ip })])).allowed, 1);
      const subjects = times(200, () => randomUUID());
      const asked = await send(subjects.map((s) => ask({ ip }, s)));
      assert.equal(asked.allowed, 0);
      // One place went to the first request. None went to the 200 that were challenged.
      const others = await send(times(9, () => ask({ ip: randomUUID() })));
      assert.equal(others.allowed, 9);
      const answered = await send(
        subjects.map((subject, i) => ({
          do: 'respond',
          action: 'capped',
          subject,
          signals: { ip },
          challenge: { id: asked.results[i]?.challenge?.id ?? '', answer: RIGHT },
        })),
      );
      assert.equal(answered.allowed, 10);
    });

    it('runs every action once when each step lands on any replica', async () => {
      const people = times(300, () => person());
      const ids = (await send(people.map((p) => p.request()))).results.map((r) => r.challenge?.id);
      const answered = await send(people.map((p, i) => p.respond(ids[i], RIGHT)));
      assert.equal(answered.allowed, people.length);
      const { results } = await send(
        times(people.length * 4, (i) => people[i % 300]!.redeem(answered.results[i % 300]?.grant)),
      );
      for (const n of people.keys())
        assert.equal(results.filter((r, i) => i % 300 === n && r.allowed).length, 1);
    });

    it('never goes over a limit while replicas are killed and replaced', async () => {
      const ip = randomUUID();
      const call: Call = { do: 'request', action: 'read', signals: { ip } };
      let died = false;
      const doomed = fleet
        .sendTo(
          1,
          times(20_000, () => call),
        )
        .catch(() => {
          died = true;
        });
      const others = Promise.all(
        [0, 2, 3].map((r) =>
          fleet.sendTo(
            r,
            times(100, () => call),
          ),
        ),
      );
      await sleep(20);
      await fleet.replace(1);
      await doomed;
      assert.ok(died, 'it was killed with work in hand');
      const seen = (await others).flatMap((r) => r.outcomes);
      assert.ok(seen.filter((o) => o.result.allowed).length <= 50);
      assert.equal(
        (await send(times(fleet.size, () => call))).allowed,
        0,
        'the new replica sees the same count',
      );
    });
  });
}
