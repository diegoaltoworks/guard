/** For writing your own storage. See docs/guides/write-a-storage-adapter.md */
import { setTimeout as sleep } from 'node:timers/promises';
import { parseRow, tidy } from './shared/rows/state.js';
import { storageOn } from './shared/rows/storage.js';
import type { StoragePort } from '../ports/storage.js';

/** What is in the row now, and the store's own time in ms. No text if there is no such row. */
export interface Row {
  readonly text: string | null | undefined;
  readonly now: number;
}
export interface Changed<T> {
  readonly result: T;
  /** Write this to the row. Undefined when nothing changed, so there is nothing to write. */
  readonly text: string | undefined;
  /** In ms. The row can be deleted after this. Null if something in it never expires. */
  readonly expiresAt: number | null;
}
export interface Step<T> {
  readonly id: string;
  readonly change: (row: Row) => Changed<T>;
}
/**
 * Read the row, call `change`, and write what it gives back, as one step that nothing else can
 * come between. Returns `result`. `change` has no side effects, so it can be run again.
 */
export type Update = <T>(step: Step<T>) => Promise<T>;

/** Storage from one function. See docs/guides/write-a-storage-adapter.md */
export const storageFrom = ({ update }: { readonly update: Update }): StoragePort =>
  storageOn((id, work) =>
    update({
      id,
      change: ({ text, now }) => {
        const state = parseRow(text);
        const changes = { any: false };
        const result = work(state, now, () => {
          changes.any = true;
        });
        if (!changes.any) return { result, text: undefined, expiresAt: null };
        const last = tidy(state, now);
        // Never long ago, even when nothing is left: DynamoDB keeps items whose time is years past.
        return {
          result,
          text: JSON.stringify(state),
          expiresAt: last === null ? null : Math.max(last, now),
        };
      },
    }),
  );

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

/** A step waiting for its turn. */
interface Job {
  /** Settles when the step is done, has failed or has run out of time. */
  readonly settled: Promise<unknown>;
  readonly live: () => boolean;
  readonly apply: (row: Row) => Changed<unknown>;
  readonly done: () => void;
  readonly fail: (error: unknown) => void;
}

function newJob<T>({
  change,
  timeoutMs,
}: Pick<Step<T>, 'change'> & { readonly timeoutMs: number }): {
  readonly job: Job;
  readonly answer: Promise<T>;
} {
  let live = true;
  let latest: Changed<T> | undefined;
  let done = () => {};
  let fail: Job['fail'] = () => {};
  const answer = new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => fail(new Error('Changing this row took too long')), timeoutMs);
    const end = () => {
      live = false;
      clearTimeout(timer);
    };
    done = () => {
      end();
      if (latest) resolve(latest.result);
    };
    fail = (error) => {
      end();
      reject(error instanceof Error ? error : new Error(String(error)));
    };
  });
  return {
    answer,
    job: {
      settled: answer.then(
        () => undefined,
        () => undefined,
      ),
      live: () => live,
      apply: (row) => {
        latest = change(row);
        return latest;
      },
      done: () => done(),
      fail: (error) => fail(error),
    },
  };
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
    const { job, answer } = newJob({ change, timeoutMs });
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
