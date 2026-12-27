/** Every rule in the storage port, worked out on one row at a time. */
import { isRecord } from './typed.js';
import type { Judgement, StoragePort } from '../ports/storage.js';

interface Until {
  readonly until: number | null;
}
interface Challenge extends Until {
  readonly intent: string;
  readonly tries: number;
  readonly issued: boolean;
}
interface Grant extends Until {
  readonly intent: string;
  readonly at: number;
}
interface Count extends Until {
  readonly n: number;
}
interface Window extends Until {
  readonly marks: Readonly<Record<string, number>>;
}
/** One row. `until: null` never expires. */
export interface RowState {
  readonly counts: Record<string, Count>;
  readonly windows: Record<string, Window>;
  readonly challenges: Record<string, Challenge>;
  readonly grants: Record<string, Grant>;
}
export const emptyRow = (): RowState => ({ counts: {}, windows: {}, challenges: {}, grants: {} });

/** One kind of thing in a row. What is out of date counts as gone. */
function kind<V extends Until>(all: Record<string, V>, now: number, touch: () => void) {
  const get = (key: string): V | undefined => {
    const entry = Object.hasOwn(all, key) ? all[key] : undefined;
    return entry && (entry.until === null || entry.until > now) ? entry : undefined;
  };
  return {
    get,
    has: (key: string) => get(key) !== undefined,
    /** 0 if it is gone, or never ends. */
    left: (key: string) => {
      const until = get(key)?.until;
      return typeof until === 'number' ? until - now : 0;
    },
    set: (key: string, value: V) => {
      all[key] = value;
      touch();
    },
    remove: (key: string) => {
      if (Object.hasOwn(all, key)) {
        Reflect.deleteProperty(all, key);
        touch();
      }
    },
  };
}

function open(state: RowState, now: number, touch: () => void) {
  return {
    now,
    counts: kind(state.counts, now, touch),
    windows: kind(state.windows, now, touch),
    challenges: kind(state.challenges, now, touch),
    grants: kind(state.grants, now, touch),
  };
}
type OpenRow = ReturnType<typeof open>;

/** Drops what is out of date, and says when the last of the rest will be. */
export function tidy(state: RowState, now: number): number | null {
  let last: number | null = 0;
  for (const all of [state.counts, state.windows, state.challenges, state.grants]) {
    for (const [key, { until }] of Object.entries<Until>(all)) {
      if (until !== null && until <= now) Reflect.deleteProperty(all, key);
      else last = until === null || last === null ? null : Math.max(last, until);
    }
  }
  return last;
}

/** Keys that must change together share the part in {braces}, so that names the row. */
function rowOf(key: string): string {
  const id = /\{(.+?)\}/.exec(key)?.[1];
  if (id === undefined) throw new Error('Every key needs a part in {braces}');
  return id;
}

/** The port, over anything that can work on one row at a time. `touch` is called when the row changes. */
export function storageOn(
  work: <T>(
    id: string,
    change: (state: RowState, now: number, touch: () => void) => T,
  ) => Promise<T>,
): StoragePort {
  const on = <T>(key: string, change: (row: OpenRow) => T) =>
    work(rowOf(key), (state, now, touch) => change(open(state, now, touch)));

  return {
    judge: ({ mode, keys, windows, ladder, burst, burstMs, persist, persistMs, memoryMs }) =>
      on(keys.ban, (row) => {
        const { counts, now } = row;
        const say = (state: Judgement['state'], more: Partial<Judgement> = {}): Judgement => ({
          state,
          started: false,
          retryMs: 0,
          burst: false,
          ...more,
          protected: counts.has(keys.protect),
        });
        const flag = (key: string, ms: number | null) =>
          counts.set(key, { n: 1, until: ms === null ? null : now + ms });
        const add = (key: string, ms: number) => {
          const { n, until } = counts.get(key) ?? { n: 0, until: now + ms };
          counts.set(key, { n: n + 1, until });
          return n + 1;
        };
        const apply = (index: number, byBurst = false) => {
          const step = ladder[index];
          if (!step) return say('ok');
          for (const key of [keys.wait, keys.challenge, keys.ignored, keys.persisted])
            counts.remove(key);
          flag(keys[step.kind], step.kind === 'challenge' ? memoryMs : step.ms || null);
          return say(step.kind, { started: true, retryMs: step.ms, burst: byBurst });
        };
        const strike = () => {
          if (!ladder.length) return say('ok');
          const n = (counts.get(keys.strikes)?.n ?? 0) + 1;
          counts.set(keys.strikes, { n, until: now + memoryMs });
          return apply(Math.min(n, ladder.length) - 1);
        };

        if (counts.has(keys.ban)) return say('ban', { retryMs: counts.left(keys.ban) });
        if (counts.has(keys.block)) return say('block', { retryMs: counts.left(keys.block) });
        if (mode === 'check') return say('ok');

        const active = counts.has(keys.wait)
          ? 'wait'
          : counts.has(keys.challenge)
            ? 'challenge'
            : undefined;
        const still = () =>
          active
            ? say(active, { retryMs: active === 'wait' ? counts.left(keys.wait) : 0 })
            : say('ok');
        if (mode === 'peek') return still();
        if (mode === 'exhausted' && active === 'challenge')
          return ladder.length ? strike() : still();
        if (active && mode !== 'failure') {
          const ignored = add(keys.ignored, burstMs);
          const jump = ladder.findIndex((s) => s.kind === 'block' || s.kind === 'ban');
          if (burst > 0 && ignored >= burst && jump >= 0) {
            counts.set(keys.strikes, { n: jump + 1, until: now + memoryMs });
            return apply(jump, true);
          }
          if (
            mode === 'request' &&
            active === 'challenge' &&
            persist > 0 &&
            ladder.length &&
            add(keys.persisted, persistMs) >= persist
          )
            return strike();
          return still();
        }
        if (mode === 'strike' || mode === 'exhausted') return ladder.length ? strike() : say('ok');

        let result: Judgement | undefined;
        for (const { key, member, windowMs, max, onHit, protectMs } of windows) {
          const seen = Object.entries(row.windows.get(key)?.marks ?? {}).filter(
            ([, at]) => at > now - windowMs,
          );
          const keep = (marks: typeof seen) =>
            row.windows.set(key, { marks: Object.fromEntries(marks), until: now + windowMs });
          const counted = seen.some(([m]) => m === member);
          if (mode === 'failure') {
            const next = [
              ...seen.filter(([m]) => m !== member),
              [member, now] satisfies [string, number],
            ];
            if (next.length < max) {
              keep(next);
              continue;
            }
            row.windows.remove(key);
            if (onHit === 'protect') {
              flag(keys.protect, protectMs);
              result ??= say('protect', { started: true });
            } else if (ladder.length && !active && (!result || result.state === 'protect'))
              result = strike();
            continue;
          }
          if (counted) continue;
          if (seen.length < max) {
            keep([...seen, [member, now]]);
            continue;
          }
          if (onHit === 'protect') {
            flag(keys.protect, protectMs);
            continue;
          }
          const [oldest, ...rest] = seen.sort(([, a], [, b]) => a - b);
          if (onHit === 'wait')
            return say('limited', { retryMs: (oldest?.[1] ?? now) + windowMs - now });
          // Free one place, so whoever waits as told gets another go.
          keep(rest);
          return strike();
        }
        return result ?? say('ok');
      }),

    put: ({ key, ttlMs }) =>
      on(key, ({ counts, now }) =>
        counts.set(key, { n: 1, until: ttlMs === undefined ? null : now + ttlMs }),
      ),
    async remove({ keys }) {
      const [first] = keys;
      if (first === undefined) return;
      await on(first, (row) => {
        for (const key of keys)
          for (const all of [row.counts, row.windows, row.challenges, row.grants]) all.remove(key);
      });
    },
    uncount: ({ key, member }) =>
      on(key, ({ windows }) => {
        const window = windows.get(key);
        if (!window || !Object.hasOwn(window.marks, member)) return;
        windows.set(key, {
          ...window,
          marks: Object.fromEntries(Object.entries(window.marks).filter(([m]) => m !== member)),
        });
      }),

    createChallenge: ({ key, intentHash, ttlMs }) =>
      on(key, ({ challenges, now }) =>
        challenges.set(key, { intent: intentHash, tries: 0, issued: false, until: now + ttlMs }),
      ),
    markIssued: ({ key }) =>
      on(key, ({ challenges }) => {
        const challenge = challenges.get(key);
        if (challenge) challenges.set(key, { ...challenge, issued: true });
      }),
    challengeIntent: ({ key }) => on(key, ({ challenges }) => challenges.get(key)?.intent ?? null),
    tryChallenge: ({ key, intentHash, maxTries }) =>
      on(key, ({ challenges }) => {
        const challenge = challenges.get(key);
        if (!challenge) return { state: 'missing' };
        if (challenge.intent !== intentHash) return { state: 'changed' };
        const tries = challenge.tries + 1;
        if (tries > maxTries) return { state: 'exhausted' };
        challenges.set(key, { ...challenge, tries });
        return { state: 'ok', last: tries === maxTries, issued: challenge.issued };
      }),
    passChallenge: ({ key, grantKey, grantMs }) =>
      on(key, ({ challenges, grants, now }) => {
        const challenge = challenges.get(key);
        if (!challenge) return false;
        challenges.remove(key);
        grants.set(grantKey, { intent: challenge.intent, at: now, until: now + grantMs });
        return true;
      }),
    grantAge: ({ key, intentHash }) =>
      on(key, ({ grants, now }) => {
        const grant = grants.get(key);
        return grant?.intent === intentHash ? Math.max(0, now - grant.at) : null;
      }),
    redeemGrant: ({ key, intentHash, maxAgeMs }) =>
      on(key, ({ grants, now }) => {
        const grant = grants.get(key);
        if (grant?.intent !== intentHash || now - grant.at >= maxAgeMs) return false;
        grants.remove(key);
        return true;
      }),
  };
}

const isRowState = (v: unknown): v is RowState =>
  isRecord(v) &&
  isRecord(v['counts']) &&
  isRecord(v['windows']) &&
  isRecord(v['challenges']) &&
  isRecord(v['grants']);

export function parseRow(text: string | null | undefined): RowState {
  if (text === null || text === undefined) return emptyRow();
  const state: unknown = JSON.parse(text);
  // Starting afresh would forget a ban.
  if (!isRowState(state)) throw new Error('This row was not written by the guard');
  return state;
}

/** Table names go into the SQL as they are, so nothing odd may get through. */
export function tableName(name: string): string {
  if (!/^\w+(\.\w+)?$/.test(name))
    throw new Error('A table name can have letters, digits and _, with one dot for a schema');
  return name;
}
