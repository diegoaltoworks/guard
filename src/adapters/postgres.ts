import { tableName } from '../core/rows.js';
import { isRecord } from '../core/typed.js';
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
export interface PostgresPool { connect(): Promise<PostgresClient> }
/* eslint-enable no-restricted-syntax */

/** A lost connection also fails the query, so that is where it is dealt with. */
const ignore = () => undefined;

/**
 * State in Postgres, one transaction for each step. It needs this table:
 *
 *   CREATE TABLE guard_state (id text PRIMARY KEY, state text, expires_at bigint);
 */
export function postgresStorage({ pool, table = 'guard_state' }: { readonly pool: PostgresPool; readonly table?: string }): StoragePort {
  const name = tableName(table);
  // Makes the row or locks the one there. SELECT ... FOR UPDATE can't lock a row that doesn't exist yet.
  const lock = `INSERT INTO ${name} AS s (id, expires_at) VALUES ($1, 0) ON CONFLICT (id) DO UPDATE SET id = s.id
    RETURNING s.state, floor(extract(epoch FROM clock_timestamp()) * 1000)::float8 AS now`;
  const write = `UPDATE ${name} SET state = $2, expires_at = $3 WHERE id = $1`;
  return storageFrom({ update: async ({ id, change }) => {
    const client = await pool.connect();
    // Without a listener, a connection lost while it is in use would end the whole process.
    client.on('error', ignore);
    let done = false;
    try {
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      const [row] = (await client.query(lock, [id])).rows;
      if (!isRecord(row)) throw new Error('Postgres did not answer with a row');
      const { result, text, expiresAt } = change({ text: typeof row['state'] === 'string' ? row['state'] : undefined, now: Number(row['now']) });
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
  } });
}
