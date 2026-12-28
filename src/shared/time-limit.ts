/** The time one call may take, whatever it is waiting for. */
export class OutOfTime extends Error {
  override readonly name = 'OutOfTime';
}

export interface TimeLimit {
  /** The work, or an `OutOfTime` if that comes first. The work itself can't be stopped. */
  readonly within: <T>(work: Promise<T>) => Promise<T>;
  readonly isOver: () => boolean;
  readonly end: () => void;
}

/** One limit for everything done within it, counted from now. */
export function startTimeLimit(ms: number | undefined): TimeLimit {
  if (ms === undefined) return { within: (work) => work, isOver: () => false, end: () => {} };
  let timer: NodeJS.Timeout | undefined;
  let isOver = false;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      isOver = true;
      reject(new OutOfTime(`The guard took longer than ${String(ms)} ms`));
    }, ms);
  });
  // It may run out while nothing is waiting for it.
  late.catch(() => undefined);
  return {
    within: (work) => Promise.race([work, late]),
    isOver: () => isOver,
    end: () => {
      clearTimeout(timer);
    },
  };
}
