/** One row of a store: everything the guard keeps about one thing. */
import { isRecord } from '../../../shared/typed.js';

export interface Until {
  readonly until: number | null;
}
export interface ChallengeEntry extends Until {
  readonly intent: string;
  readonly tries: number;
  readonly issued: boolean;
}
export interface GrantEntry extends Until {
  readonly intent: string;
  readonly at: number;
}
export interface CountEntry extends Until {
  readonly n: number;
}
export interface WindowEntry extends Until {
  readonly marks: Readonly<Record<string, number>>;
}
/** One row. `until: null` never expires. */
export interface RowState {
  readonly counts: Record<string, CountEntry>;
  readonly windows: Record<string, WindowEntry>;
  readonly challenges: Record<string, ChallengeEntry>;
  readonly grants: Record<string, GrantEntry>;
}
export const buildEmptyRow = (): RowState => ({
  counts: {},
  windows: {},
  challenges: {},
  grants: {},
});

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

const isRowState = (v: unknown): v is RowState =>
  isRecord(v) &&
  isRecord(v['counts']) &&
  isRecord(v['windows']) &&
  isRecord(v['challenges']) &&
  isRecord(v['grants']);

export function parseRow(text: string | null | undefined): RowState {
  if (text === null || text === undefined) return buildEmptyRow();
  const state: unknown = JSON.parse(text);
  // Starting afresh would forget a ban.
  if (!isRowState(state)) throw new Error('This row was not written by the guard');
  return state;
}
