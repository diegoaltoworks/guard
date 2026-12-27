import type { Changed, Row, Step } from './update.js';

/** A step waiting for its turn. */
export interface Job {
  /** Settles when the step is done, has failed or has run out of time. */
  readonly settled: Promise<unknown>;
  readonly live: () => boolean;
  readonly apply: (row: Row) => Changed<unknown>;
  readonly done: () => void;
  readonly fail: (error: unknown) => void;
}

export function createJob<T>({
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
