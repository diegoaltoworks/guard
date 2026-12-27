/** Every rule in the storage port, worked out on one row at a time. */
import type { StoragePort } from '../../../ports/storage.js';
import { judge } from './judge.js';
import type { RowState } from './state.js';
import { openRow } from './view.js';
import type { OpenRow } from './view.js';

/** Keys that must change together share the part in {braces}, so that names the row. */
function readRowId(key: string): string {
  const id = /\{(.+?)\}/.exec(key)?.[1];
  if (id === undefined) throw new Error('Every key needs a part in {braces}');
  return id;
}

/** The port, over anything that can work on one row at a time. `touch` is called when the row changes. */
export function createRowStorage(
  work: <T>(
    id: string,
    change: (state: RowState, now: number, touch: () => void) => T,
  ) => Promise<T>,
): StoragePort {
  const on = <T>(key: string, change: (row: OpenRow) => T) =>
    work(readRowId(key), (state, now, touch) => change(openRow(state, now, touch)));

  return {
    judge: (input) => on(input.keys.ban, (row) => judge(row, input)),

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
    createGrant: ({ key, intentHash, ttlMs }) =>
      on(key, ({ grants, now }) =>
        grants.set(key, { intent: intentHash, at: now, until: now + ttlMs }),
      ),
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
