/** Several replicas of one app, with calls spread over them as a load balancer would. */
import { fork } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { Call, Outcome, Report, Settings } from './replica.js';
import type { Target } from './databases.js';
import type { Grant } from '../src/index.js';

interface Replica {
  send(calls: readonly Call[]): Promise<Report>;
  kill(): void;
}

async function startReplica(settings: Settings): Promise<Replica> {
  const child: ChildProcess = fork(
    fileURLToPath(new URL('./replica.js', import.meta.url)),
    [JSON.stringify(settings)],
    { execArgv: ['--expose-gc'] },
  );
  const waiting = new Map<number, { done: (r: Report) => void; fail: (e: Error) => void }>();
  let next = 0;
  await new Promise<void>((ready, fail) => {
    child.once('exit', () => {
      const gone = new Error('The replica is gone');
      fail(gone);
      waiting.forEach((w) => w.fail(gone));
      waiting.clear();
    });
    child.on(
      'message',
      (message: { ready: true } | { ready?: undefined; id: number; report: Report }) => {
        if (message.ready) return void ready();
        waiting.get(message.id)?.done(message.report);
        waiting.delete(message.id);
      },
    );
  });
  return {
    send: (calls) =>
      new Promise((done, fail) => {
        if (!child.connected) return void fail(new Error('The replica is gone'));
        waiting.set(next, { done, fail });
        child.send({ id: next++, calls });
      }),
    kill: () => void child.kill('SIGKILL'),
  };
}

export type Fleet = Awaited<ReturnType<typeof startFleet>>;

export async function startFleet({
  target,
  size = 4,
  timeoutMs = 5_000,
}: {
  target: Target;
  size?: number;
  timeoutMs?: number;
}) {
  const replicas = await Promise.all(
    Array.from({ length: size }, () => startReplica({ target, timeoutMs })),
  );
  let turn = 0;
  return {
    size,
    /** All of them at once. Outcomes come back in the order of the calls. */
    async send(calls: readonly Call[]) {
      const first = turn++;
      const shares = replicas.map((_, r) => calls.filter((_call, i) => (i + first) % size === r));
      const reports = await Promise.all(
        replicas.map((replica, r) => replica.send(shares[r] ?? [])),
      );
      const at = replicas.map(() => 0);
      const outcomes = calls.map((_call, i): Outcome => {
        const r = (i + first) % size;
        const outcome = reports[r]?.outcomes[at[r] ?? 0];
        at[r] = (at[r] ?? 0) + 1;
        if (!outcome) throw new Error('A replica left a call unanswered');
        return outcome;
      });
      const sum = (of: (r: Report) => number) => reports.reduce((total, r) => total + of(r), 0);
      return {
        outcomes,
        results: outcomes.map((o) => o.result),
        allowed: outcomes.filter((o) => o.result.allowed).length,
        sent: sum((r) => r.sent),
        checked: sum((r) => r.checked),
        errors: sum((r) => r.errors),
        said: reports.map((r) => r.said),
        heapBytes: Math.max(...reports.map((r) => r.heapBytes)),
      };
    },
    /** To one replica only. Rejects if it dies first. */
    sendTo: (index: number, calls: readonly Call[]) => {
      const replica = replicas[index];
      if (!replica) throw new Error('No such replica');
      return replica.send(calls);
    },
    kill: (index: number) => replicas[index]?.kill(),
    async replace(index: number) {
      replicas[index]?.kill();
      replicas[index] = await startReplica({ target, timeoutMs });
    },
    stop: () => replicas.forEach((r) => r.kill()),
  };
}

export const times = <T>(n: number, make: (i: number) => T): T[] =>
  Array.from({ length: n }, (_, i) => make(i));

/** Somebody new, changing their own account. */
export function person() {
  const id = randomUUID();
  const base = {
    action: 'change',
    subject: id,
    metadata: { newEmail: `${id}@example.com` },
    signals: { ip: id },
  } as const;
  return {
    request: (): Call => ({ ...base, do: 'request' }),
    respond: (challenge: string | undefined, answer: string): Call => ({
      ...base,
      do: 'respond',
      challenge: { id: challenge ?? '', answer },
    }),
    redeem: (grant?: Grant): Call => ({ ...base, do: 'redeem', grant }),
  };
}
