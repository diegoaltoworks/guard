import { setTimeout as sleep } from 'node:timers/promises';
import { checkTableName } from './shared/table-name.js';
import { isList, isRecord } from '../shared/typed.js';
import type { StoragePort } from '../ports/storage.js';
import { storageFrom } from './storage.js';
import type { Step } from './storage.js';

/** The part of a "mysql2/promise" connection this adapter uses. */
export interface MysqlConnection {
  query(options: { sql: string; values: unknown[]; timeout: number }): Promise<[unknown, unknown]>;
  release(): void;
  destroy(): void;
}
/** The part of a "mysql2/promise" pool this adapter uses. */
export interface MysqlPool {
  getConnection(): Promise<MysqlConnection>;
}

/** InnoDB may pick one of two calls to give way. It has been rolled back, so it is safe to run again. */
const isDeadlock = (error: unknown) => isRecord(error) && error['code'] === 'ER_LOCK_DEADLOCK';
const TRIES = 10;

/** In UTC, because local time repeats an hour each year. */
const NOW = "TIMESTAMPDIFF(MICROSECOND, '1970-01-01', UTC_TIMESTAMP(3)) DIV 1000 AS at";
const readText = (row: Readonly<Record<string, unknown>> | undefined) =>
  typeof row?.['state'] === 'string' ? row['state'] : undefined;

/**
 * State in MySQL, one transaction for each change. The pool must reach the primary, never a copy that may be behind. It needs this table:
 *
 *   CREATE TABLE guard_state (id varchar(191) PRIMARY KEY, state longtext, expires_at bigint) ENGINE = InnoDB;
 */
export function mysqlStorage({
  pool,
  table = 'guard_state',
  timeoutMs = 5_000,
}: {
  readonly pool: MysqlPool;
  readonly table?: string;
  /** How long to wait for each answer: the client has no setting for this. Default 5000. */
  readonly timeoutMs?: number;
}): StoragePort {
  const name = checkTableName(table);
  const look = `SELECT (SELECT state FROM ${name} WHERE id = ?) AS state, ${NOW}, @@autocommit AS autocommit`;
  async function once<T>({ id, change }: Step<T>): Promise<T> {
    const connection = await pool.getConnection();
    const query = async (sql: string, ...values: unknown[]) => {
      const [rows] = await connection.query({ sql, values, timeout: timeoutMs });
      const row = isList(rows) ? rows[0] : undefined;
      return isRecord(row) ? row : undefined;
    };
    let done = false;
    try {
      // Most rows are only looked at, and some are shared by every caller. A look must not make them queue.
      const seen = await query(look, id);
      // Without autocommit, it may have read from a transaction that an earlier caller left open, so it may be old.
      if (Number(seen?.['autocommit']) === 1) {
        const { result, text } = change({ text: readText(seen), now: Number(seen?.['at']) });
        if (text === undefined) {
          done = true;
          return result;
        }
      }
      for (;;) {
        await query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
        await query('START TRANSACTION');
        const row = await query(`SELECT state FROM ${name} WHERE id = ? FOR UPDATE`, id);
        // Asked only now, because the wait for the lock is over.
        const clock = await query(`SELECT ${NOW}`);
        const { result, text, expiresAt } = change({
          text: readText(row),
          now: Number(clock?.['at']),
        });
        if (row && text !== undefined)
          await query(
            `UPDATE ${name} SET state = ?, expires_at = ? WHERE id = ?`,
            text,
            expiresAt,
            id,
          );
        await query('COMMIT');
        if (row || text === undefined) {
          done = true;
          return result;
        }
        // A row that isn't there can't be locked. Made on its own and then locked, because callers
        // that make it inside their transactions would deadlock.
        await query(`INSERT IGNORE INTO ${name} (id, expires_at) VALUES (?, 0)`, id);
      }
    } finally {
      // Closing a connection rolls back whatever it left open, and never waits for an answer.
      if (done) connection.release();
      else connection.destroy();
    }
  }
  return storageFrom({
    update: async ({ id, change }) => {
      // MySQL compares text without regard to case by default, and two ids may differ only in that.
      const step = { id: Buffer.from(id).toString('hex'), change };
      for (let tries = 1; ; tries++) {
        try {
          return await once(step);
        } catch (error) {
          if (!isDeadlock(error) || tries === TRIES) throw error;
          await sleep(Math.random() * 10 * tries);
        }
      }
    },
  });
}
