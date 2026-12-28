import { checkTableName } from './shared/table-name.js';
import { isRecord } from '../shared/typed.js';
import type { StoragePort } from '../ports/storage.js';
import { storageFrom } from './storage.js';

/* eslint-disable no-restricted-syntax -- somebody else's */
/** The part of a `DatabaseSync`, from "node:sqlite", that this adapter uses. */
export interface SqliteDatabase {
  exec(sql: string): unknown;
  prepare(sql: string): {
    get(...values: string[]): unknown;
    run(...values: (string | number | null)[]): unknown;
  };
}
/* eslint-enable no-restricted-syntax */

/**
 * State in one SQLite file, for processes on one machine. It needs this table:
 *
 *   CREATE TABLE guard_state (id TEXT PRIMARY KEY, state TEXT NOT NULL, expires_at INTEGER);
 *
 * Give it a connection of its own, with a `busy_timeout` so that processes wait for each other.
 */
export function sqliteStorage({
  db,
  table = 'guard_state',
}: {
  readonly db: SqliteDatabase;
  readonly table?: string;
}): StoragePort {
  const name = checkTableName(table);
  const read = db.prepare(`SELECT state FROM ${name} WHERE id = ?`);
  const write = db.prepare(
    `INSERT OR REPLACE INTO ${name} (id, state, expires_at) VALUES (?, ?, ?)`,
  );
  return storageFrom({
    update: async ({ id, change }) => {
      const from = () => {
        const row = read.get(id);
        return change({ text: isRecord(row) ? String(row['state']) : undefined, now: Date.now() });
      };
      // Most rows are only looked at. A look must not wait for a turn to write.
      const seen = from();
      if (seen.text === undefined) return seen.result;
      // Lets one writer in at a time, across every process with the file open. Nothing here awaits, so nothing in this one can come between.
      db.exec('BEGIN IMMEDIATE');
      let done = false;
      try {
        const { result, text, expiresAt } = from();
        if (text !== undefined) write.run(id, text, expiresAt);
        db.exec('COMMIT');
        done = true;
        return result;
      } finally {
        if (!done) db.exec('ROLLBACK');
      }
    },
  });
}
