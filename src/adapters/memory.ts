import { randomBytes } from 'node:crypto';
import type { ChallengePort } from '../ports/challenge.js';
import type { StoragePort } from '../ports/storage.js';
import { buildEmptyRow, tidy } from './shared/rows/state.js';
import type { RowState } from './shared/rows/state.js';
import { createRowStorage } from './shared/rows/storage.js';
import { storedCode } from './stored-code.js';
import type { CodeStore, StoredCodeOptions } from './stored-code.js';

const SWEEP_MS = 60_000;

/** State lives in this process: not shared between servers, lost on restart. */
export function memoryStorage({
  now = Date.now,
}: { readonly now?: () => number } = {}): StoragePort {
  const rows = new Map<string, RowState>();
  let sweepAt = now() + SWEEP_MS;
  /** Without this, rows that are never read again would pile up. */
  const sweep = (at: number) => {
    if (at < sweepAt) return;
    for (const [id, state] of rows) if (tidy(state, at) === 0) rows.delete(id);
    sweepAt = at + SWEEP_MS;
  };
  return createRowStorage(async (id, change) => {
    const at = now();
    sweep(at);
    const state = rows.get(id) ?? buildEmptyRow();
    return change(state, at, () => {
      rows.set(id, state);
    });
  });
}

/** Codes kept in this process: not shared between servers, lost on restart. */
export function memoryChallenge({
  send,
  generate,
}: Pick<StoredCodeOptions, 'send' | 'generate'>): ChallengePort {
  const codes = new Map<string, { codeHash: string; expiresAt: Date }>();
  let sweepAt = Date.now() + SWEEP_MS;
  const store: CodeStore = {
    async save({ id, codeHash, expiresAt }) {
      const now = Date.now();
      if (now >= sweepAt) {
        for (const [old, code] of codes) if (code.expiresAt.getTime() <= now) codes.delete(old);
        sweepAt = now + SWEEP_MS;
      }
      codes.set(id, { codeHash, expiresAt });
    },
    find: async ({ id }) => codes.get(id),
    async remove({ id }) {
      codes.delete(id);
    },
  };
  // The codes don't outlive the process, so neither does the secret.
  return storedCode({
    store,
    secret: randomBytes(32).toString('hex'),
    send,
    ...(generate && { generate }),
  });
}
