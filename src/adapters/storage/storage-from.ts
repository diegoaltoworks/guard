import type { StoragePort } from '../../ports/storage.js';
import { parseRow, tidy } from '../shared/rows/state.js';
import { createRowStorage } from '../shared/rows/storage.js';
import type { Update } from './update.js';

/** Storage from one function. See docs/guides/write-a-storage-adapter.md */
export const storageFrom = ({ update }: { readonly update: Update }): StoragePort =>
  createRowStorage((id, work) =>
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
