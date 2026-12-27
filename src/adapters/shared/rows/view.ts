/** A row as it is at one moment. What is out of date counts as gone. */
import type { RowState, Until } from './state.js';

/** One kind of thing in a row. What is out of date counts as gone. */
function entries<V extends Until>(all: Record<string, V>, now: number, touch: () => void) {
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

export function openRow(state: RowState, now: number, touch: () => void) {
  return {
    now,
    counts: entries(state.counts, now, touch),
    windows: entries(state.windows, now, touch),
    challenges: entries(state.challenges, now, touch),
    grants: entries(state.grants, now, touch),
  };
}
export type OpenRow = ReturnType<typeof openRow>;
