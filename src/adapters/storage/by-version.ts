/** For a store that compares versions instead of locking. */
import { setTimeout as sleep } from 'node:timers/promises';
import { createJob } from './job.js';
import type { Job } from './job.js';
import type { Update } from './update.js';

export interface VersionedRow {
  readonly text: string;
  readonly version: string;
}
export interface Versions {
  /** The latest row, never a copy that may be behind. Undefined if there is none. */
  readonly read: (row: { readonly id: string }) => Promise<VersionedRow | undefined>;
  /**
   * Write the row only if its version is still `was`, or only if there is no row when `was` is
   * undefined. False if somebody else got there first.
   */
  readonly save: (
    row: VersionedRow & {
      readonly id: string;
      readonly was: string | undefined;
      readonly expiresAt: number | null;
    },
  ) => Promise<boolean>;
  /** How long one step may take in all, with any waiting and trying again. Default 5000. */
  readonly timeoutMs?: number | undefined;
}

/** `update` for a store that can't lock a row, but can refuse to overwrite a newer one. */
export function byVersion({ read, save, timeoutMs = 5_000 }: Versions): Update {
  /** Steps on one row that arrive together share a read and a write, so only other processes are competed with. */
  const waiting = new Map<string, Job[]>();
  let n = 0;
  const mine = `${String(Date.now())}-${Math.random().toString(36).slice(2)}`;

  async function attempt(id: string, jobs: readonly Job[]) {
    /** Our last write that was refused. */
    let sent: string | undefined;
    for (let wait = 1; ; wait = Math.min(50, wait * 2)) {
      const row = await read({ id });
      // It was written after all: the reply was lost, and the client sent it again.
      if (sent !== undefined && row?.version === sent) break;
      const live = jobs.filter((job) => job.live());
      if (!live.length) return;
      const now = Date.now();
      let text = row?.text;
      let write: { readonly text: string; readonly expiresAt: number | null } | undefined;
      for (const job of live) {
        const changed = job.apply({ text, now });
        if (changed.text === undefined) continue;
        text = changed.text;
        write = { text, expiresAt: changed.expiresAt };
      }
      if (!write) break;
      // Never a number that goes up: a row that was deleted and made again could reach the same one.
      const version = `${mine}-${String(n++)}`;
      if (await save({ id, ...write, was: row?.version, version })) break;
      sent = version;
      await sleep(Math.random() * wait);
    }
    for (const job of jobs) job.done();
  }

  async function work(id: string, queue: Job[]) {
    while (queue.length) {
      const jobs = queue.splice(0).filter((job) => job.live());
      attempt(id, jobs).catch((error: unknown) => {
        for (const job of jobs) job.fail(error);
      });
      // Not the attempt itself: a store that never answers must not hold up the steps after these.
      await Promise.all(jobs.map((job) => job.settled));
    }
    waiting.delete(id);
  }

  return ({ id, change }) => {
    const { job, answer } = createJob({ change, timeoutMs });
    const queue = waiting.get(id);
    if (queue) queue.push(job);
    else {
      const started = [job];
      waiting.set(id, started);
      void work(id, started);
    }
    return answer;
  };
}
