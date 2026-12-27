/** The checks that every part of a strategy uses. Each one throws, and names the strategy. */
import { toMs } from '../../shared/duration.js';
import { isRecord } from '../../shared/typed.js';

/** Every field there is. One that isn't here is an error, because a misspelt rule would otherwise be silently absent. */
const FIELDS = {
  strategy: ['mode', 'level', 'limits', 'escalation', 'challenge', 'grants', 'onStorageError'],
  limit: ['limiter', 'per', 'count', 'max', 'window', 'onHit', 'protectFor'],
  external: ['per', 'limiter', 'onHit'],
  escalation: ['steps', 'burst', 'persist', 'forgetAfter', 'shared'],
  challenge: ['by', 'discreet', 'expires', 'maxTries', 'issues', 'validFor'],
  window: ['max', 'window'],
  issues: ['max', 'window', 'perSource'],
} as const;

export function createChecker(name: string) {
  const fail = (why: string): never => {
    throw new Error(`Strategy for "${name}" ${why}`);
  };
  const object = (v: unknown, kind: keyof typeof FIELDS, what: string) => {
    if (!isRecord(v)) return fail(`needs ${what} to be an object`);
    const known: readonly string[] = FIELDS[kind];
    const extra = Object.keys(v).find((k) => !known.includes(k));
    if (extra !== undefined) fail(`has an unknown field "${extra}" in ${what}`);
    return v;
  };
  const whole = (n: unknown, min: number, what: string) => {
    if (!Number.isInteger(n) || Number(n) < min)
      fail(`needs ${what} to be a whole number of ${String(min)} or more`);
  };
  const flag = (v: unknown, what: string) => {
    if (v !== undefined && typeof v !== 'boolean') fail(`needs ${what} to be true or false`);
  };
  const duration = (v: unknown) => {
    if (v !== undefined) toMs(v);
  };
  /** A number, or a number in a window of its own. */
  const allowance = (v: unknown, what: string) => {
    if (v === undefined) return;
    if (!isRecord(v)) {
      whole(v, 0, what);
      return;
    }
    const { max, window } = object(v, 'window', what);
    whole(max, 0, `${what}.max`);
    toMs(window);
  };
  return { fail, object, whole, flag, duration, allowance };
}
export type Checker = ReturnType<typeof createChecker>;

/** For a message about something that should have been text. */
export const describeValue = (v: unknown) => (typeof v === 'string' ? v : typeof v);
