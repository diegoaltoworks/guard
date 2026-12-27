import { checkTableName } from './shared/table-name.js';
import { isRecord } from '../shared/typed.js';
import type { StoragePort } from '../ports/storage.js';
import { storageFrom } from './storage.js';

/* eslint-disable no-restricted-syntax -- somebody else's */
/** The part of a "pg" client this adapter uses. */
export interface PostgresClient {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
  release(destroy?: boolean): void;
  on(event: 'error', listener: () => void): unknown;
  removeListener(event: 'error', listener: () => void): unknown;
}
/** The part of a "pg" pool this adapter uses. */
export interface PostgresPool {
  connect(): Promise<PostgresClient>;
}
/* eslint-enable no-restricted-syntax */

/** A lost connection also fails the query, so that is where it is dealt with. */
const ignore = () => undefined;

/**
 * State in Postgres, one transaction for each change. The pool must reach the primary, never a copy that may be behind. It needs this table:
 *
 *   CREATE TABLE guard_state (id text PRIMARY KEY, state text, expires_at bigint);
 */
export function postgresStorage({
  pool,
  table = 'guard_state',
}: {
  readonly pool: PostgresPool;
  readonly table?: string;
}): StoragePort {
  const name = checkTableName(table);
  const now = 'floor(extract(epoch FROM clock_timestamp()) * 1000)::float8 AS now';
  const look = `SELECT s.state, ${now} FROM (SELECT 1) AS one LEFT JOIN ${name} AS s ON s.id = $1`;
  // Makes the row or locks the one there. SELECT ... FOR UPDATE can't lock a row that doesn't exist yet.
  const lock = `INSERT INTO ${name} AS s (id, expires_at) VALUES ($1, 0) ON CONFLICT (id) DO UPDATE SET id = s.id
    RETURNING s.state, ${now}`;
  const write = `UPDATE ${name} SET state = $2, expires_at = $3 WHERE id = $1`;
  return storageFrom({
    update: async ({ id, change }) => {
      const client = await pool.connect();
      // Without a listener, a connection lost while it is in use would end the whole process.
      client.on('error', ignore);
      let done = false;
      const from = async (sql: string) => {
        const [row] = (await client.query(sql, [id])).rows;
        if (!isRecord(row)) throw new Error('Postgres did not answer with a row');
        return change({
          text: typeof row['state'] === 'string' ? row['state'] : undefined,
          now: Number(row['now']),
        });
      };
      try {
        // Most rows are only looked at, and some are shared by every caller. A look must not make them queue.
        const seen = await from(look);
        if (seen.text === undefined) {
          done = true;
          return seen.result;
        }
        await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
        const { result, text, expiresAt } = await from(lock);
        if (text !== undefined) await client.query(write, [id, text, expiresAt]);
        // With nothing to keep, leave no trace of having looked.
        await client.query(text === undefined ? 'ROLLBACK' : 'COMMIT');
        done = true;
        return result;
      } finally {
        // Closing a connection rolls back whatever it left open, and never waits for an answer.
        client.release(!done);
        client.removeListener('error', ignore);
      }
    },
  });
}
