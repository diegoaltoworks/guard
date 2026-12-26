import type { StoragePort } from '../ports/storage.js';
import { emptyRow, storageOn, tidy } from '../core/rows.js';
import type { RowState } from '../core/rows.js';

const SWEEP_MS = 60_000;

/** State lives in this process: not shared between servers, lost on restart. */
export function memoryStorage({ now = Date.now }: { readonly now?: () => number } = {}): StoragePort {
  const rows = new Map<string, RowState>();
  let sweepAt = now() + SWEEP_MS;
  /** Without this, rows that are never read again would pile up. */
  const sweep = (at: number) => {
    if (at < sweepAt) return;
    for (const [id, state] of rows) if (tidy(state, at) === 0) rows.delete(id);
    sweepAt = at + SWEEP_MS;
  };
  return storageOn(async (id, change) => {
    const at = now();
    sweep(at);
    const state = rows.get(id) ?? emptyRow();
    return change(state, at, () => { rows.set(id, state); });
  });
}
