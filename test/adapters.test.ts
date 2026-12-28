import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Redis } from 'ioredis';
import pg from 'pg';
import { memoryStorage } from '../src/adapters/memory.js';
import { mysqlStorage } from '../src/adapters/mysql.js';
import { postgresStorage } from '../src/adapters/postgres.js';
import { fromIoredis, redisStorage } from '../src/adapters/redis.js';
import { sqliteStorage } from '../src/adapters/sqlite.js';
import { buildEmptyRow } from '../src/adapters/shared/rows/state.js';
import { byVersion, storageFrom } from '../src/adapters/storage.js';
import type { VersionedRow } from '../src/adapters/storage.js';
import { storageContract } from '../src/testing/storage-contract.js';
import { redisUrl } from './redis-url.js';

storageContract({ name: 'memory', open: () => memoryStorage() });

const url = redisUrl;
if (url) {
  const open: Redis[] = [];
  storageContract({
    name: 'redis',
    open: () => {
      const client = new Redis(url);
      open.push(client);
      return redisStorage({ run: fromIoredis({ client: client }) });
    },
  });
  after(() => open.forEach((c) => c.disconnect()));
}

const sqlite = await import('node:sqlite').catch(() => undefined);
if (sqlite) {
  const dir = mkdtempSync(join(tmpdir(), 'guard-sqlite-'));
  after(() => rmSync(dir, { recursive: true, force: true }));
  storageContract({
    name: 'sqlite',
    open: () => {
      const db = new sqlite.DatabaseSync(join(dir, 'guard.db'));
      db.exec(
        'PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS guard_state (id TEXT PRIMARY KEY, state TEXT NOT NULL, expires_at INTEGER)',
      );
      return sqliteStorage({ db });
    },
  });

  describe('sqlite', () => {
    it('looks without waiting for whoever is writing, and still waits its turn to write', async () => {
      const open = () => {
        const db = new sqlite.DatabaseSync(join(dir, 'look.db'));
        db.exec(
          'PRAGMA busy_timeout = 0; PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS guard_state (id TEXT PRIMARY KEY, state TEXT NOT NULL, expires_at INTEGER)',
        );
        return db;
      };
      const [mine, other] = [open(), open()];
      const storage = sqliteStorage({ db: mine });
      const challenge = { key: 'g:{a}:challenge', intentHash: 'x', ttlMs: 60_000 };
      await storage.createChallenge(challenge);
      other.exec('BEGIN IMMEDIATE');
      assert.equal(await storage.challengeIntent(challenge), 'x');
      await assert.rejects(storage.put({ key: 'g:{a}:ban' }), /locked/);
      other.exec('ROLLBACK');
      await storage.put({ key: 'g:{a}:ban' });
      mine.close();
      other.close();
    });
  });
}

/** A store that can only refuse to overwrite, slow enough for calls to overlap. */
function versions() {
  const rows = new Map<string, VersionedRow>();
  const away = () => sleep(Math.random() * 2);
  return {
    rows,
    ports: {
      read: async ({ id }: { id: string }) => {
        await away();
        return rows.get(id);
      },
      save: async ({
        id,
        was,
        text,
        version,
      }: VersionedRow & { id: string; was: string | undefined }) => {
        await away();
        return rows.get(id)?.version === was && Boolean(rows.set(id, { text, version }));
      },
    },
  };
}
const { ports } = versions();
// Two of them, as two processes would be: each has a queue of its own.
storageContract({ name: 'by version', open: () => storageFrom({ update: byVersion(ports) }) });

describe('postgres', () => {
  it('survives losing the connection in the middle of a step', async () => {
    const message = (type: string, body: Buffer) => {
      const head = Buffer.alloc(5);
      head.write(type);
      head.writeInt32BE(body.length + 4, 1);
      return Buffer.concat([head, body]);
    };
    const server = createServer((socket) => {
      socket.on('error', () => undefined);
      // Lets anyone in, then hangs up on the first query.
      socket.once('data', () => {
        socket.write(
          Buffer.concat([message('R', Buffer.alloc(4)), message('Z', Buffer.from('I'))]),
        );
        socket.once('data', () => socket.destroy());
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const address = server.address();
    const pool = new pg.Pool({
      host: '127.0.0.1',
      port: typeof address === 'object' && address ? address.port : 0,
      user: 'u',
      database: 'd',
    });
    pool.on('error', () => undefined);
    await assert.rejects(postgresStorage({ pool }).put({ key: 'k:{row}:ban' }));
    await sleep(20);
    await pool.end();
    server.close();
  });
  it('takes no lock, and one query, to look', async () => {
    const asked: string[] = [];
    let state: unknown = null;
    const pool = {
      connect: async () => ({
        on: () => undefined,
        removeListener: () => undefined,
        release: () => undefined,
        query: async (text: string, values: unknown[] = []) => {
          asked.push(/^\w+/.exec(text)?.[0] ?? '');
          if (text.startsWith('UPDATE')) state = values[1];
          return { rows: [{ state, now: Date.now() }] };
        },
      }),
    };
    const storage = postgresStorage({ pool });
    const grant = { key: 'k:{row}:grant', intentHash: 'i', maxAgeMs: 1_000 };
    assert.equal(await storage.redeemGrant(grant), false);
    assert.deepEqual(asked.splice(0), ['SELECT']);
    await storage.put({ key: 'k:{row}:ban' });
    assert.deepEqual(asked.splice(0), ['SELECT', 'BEGIN', 'INSERT', 'UPDATE', 'COMMIT']);
  });
  it('refuses a table name that is not one', () => {
    const pool = {
      connect: async () => {
        throw new Error('never');
      },
    };
    assert.throws(() => postgresStorage({ pool, table: 'x; DROP TABLE users' }), /table name/);
  });
});

describe('mysql', () => {
  const now = Date.now();
  /** Answers as a server with this row, and notes what it was asked. */
  function server({ state, autocommit = 1 }: { state?: string; autocommit?: 0 | 1 }) {
    const asked: string[] = [];
    const ended: string[] = [];
    const connection = {
      query: async ({ sql }: { sql: string }): Promise<[unknown, unknown]> => {
        asked.push(sql);
        const row = state === undefined ? [] : [{ state }];
        if (sql.includes('@@autocommit')) return [[{ state, at: now, autocommit }], []];
        if (sql.includes('FOR UPDATE')) return [row, []];
        return [[{ at: now }], []];
      },
      release: () => void ended.push('release'),
      destroy: () => void ended.push('destroy'),
    };
    return {
      asked,
      ended,
      storage: mysqlStorage({ pool: { getConnection: async () => connection } }),
    };
  }
  const look = { key: 'g:{a}:challenge' };
  const locks = (asked: readonly string[]) => asked.some((sql) => sql.includes('FOR UPDATE'));

  it('takes no lock, and one query, to look', async () => {
    const { asked, ended, storage } = server({});
    assert.equal(await storage.challengeIntent(look), null);
    assert.equal(asked.length, 1);
    assert.equal(locks(asked), false);
    assert.deepEqual(ended, ['release']);
  });

  it('locks the row, and reads it again, to change it', async () => {
    const { asked, storage } = server({ state: JSON.stringify(buildEmptyRow()) });
    await storage.put({ key: 'g:{a}:ban' });
    assert.ok(locks(asked));
    assert.ok(
      asked.findIndex((q) => q.startsWith('UPDATE')) >
        asked.findIndex((q) => q.includes('FOR UPDATE')),
    );
    assert.equal(asked.at(-1), 'COMMIT');
  });

  it('locks even to look when autocommit is off, because a plain read may then be old', async () => {
    const { asked, storage } = server({ autocommit: 0 });
    await storage.challengeIntent(look);
    assert.ok(locks(asked));
    assert.equal(asked.at(-1), 'COMMIT');
  });
});

describe('storage from rows', () => {
  const key = 'k:{row}:ban';
  it('gives up, and says so, when it never gets its turn', async () => {
    const storage = storageFrom({
      update: byVersion({ ...ports, save: async () => false, timeoutMs: 30 }),
    });
    await assert.rejects(storage.put({ key }), /took too long/);
  });
  it('carries on with the next call after one fails', async () => {
    let fail = true;
    const storage = storageFrom({
      update: byVersion({
        ...versions().ports,
        save: async () => {
          if (fail) throw new Error('down');
          return true;
        },
      }),
    });
    const first = storage.put({ key });
    const second = storage.put({ key });
    await assert.rejects(first, /down/);
    fail = false;
    await assert.doesNotReject(second.catch(() => storage.put({ key })));
  });
  it('does not do it twice when the reply to a write is lost', async () => {
    const { ports: own } = versions();
    let lose = false;
    // As a client does that sends it again: the first was written, so the second is refused.
    const storage = storageFrom({
      update: byVersion({
        ...own,
        save: async (row) => {
          const saved = await own.save(row);
          return saved && !lose;
        },
      }),
    });
    const [challenge, grant] = ['k:{row}:challenge', 'k:{row}:grant'];
    await storage.createChallenge({ key: challenge, intentHash: 'i', ttlMs: 5_000 });
    await storage.passChallenge({ key: challenge, grantKey: grant, grantMs: 5_000 });
    lose = true;
    assert.equal(await storage.redeemGrant({ key: grant, intentHash: 'i', maxAgeMs: 5_000 }), true);
    assert.equal(
      await storage.redeemGrant({ key: grant, intentHash: 'i', maxAgeMs: 5_000 }),
      false,
    );
  });
  it('lets calls about one row share a read and a write', async () => {
    const { ports: own } = versions();
    let writes = 0;
    const storage = storageFrom({
      update: byVersion({
        ...own,
        save: (row) => {
          writes++;
          return own.save(row);
        },
      }),
    });
    const [challenge, intentHash] = ['k:{row}:challenge', 'i'];
    await storage.createChallenge({ key: challenge, intentHash, ttlMs: 5_000 });
    const tries = await Promise.all(
      Array.from({ length: 50 }, () =>
        storage.tryChallenge({ key: challenge, intentHash, maxTries: 3 }),
      ),
    );
    assert.equal(tries.filter((t) => t.state === 'ok').length, 3);
    assert.ok(writes < 5);
  });
  it('is not stuck for ever behind a call that never got an answer', async () => {
    const { ports: own } = versions();
    let hang = true;
    const storage = storageFrom({
      update: byVersion({
        ...own,
        timeoutMs: 50,
        read: (row) => (hang ? new Promise(() => {}) : own.read(row)),
      }),
    });
    await assert.rejects(storage.put({ key }), /took too long/);
    hang = false;
    await storage.put({ key });
  });
  it('does not make a queue wait longer than one call would', async () => {
    const storage = storageFrom({
      update: byVersion({
        timeoutMs: 50,
        save: async () => true,
        read: async () => {
          await sleep(100);
          throw new Error('no answer');
        },
      }),
    });
    const began = Date.now();
    await Promise.allSettled(Array.from({ length: 20 }, () => storage.put({ key })));
    assert.ok(Date.now() - began < 1_000);
  });
  it('writes nothing when nothing changed', async () => {
    const { rows, ports: own } = versions();
    const storage = storageFrom({ update: byVersion(own) });
    assert.equal(await storage.challengeIntent({ key }), null);
    await storage.remove({ keys: [key] });
    assert.equal(rows.size, 0);
  });
  it('refuses a row that it did not write, rather than forget a ban', async () => {
    const storage = storageFrom({
      update: async ({ change }) => change({ text: '{"other":1}', now: 0 }).result,
    });
    await assert.rejects(storage.challengeIntent({ key }), /not written by the guard/);
  });
  it('says when a row can go, and never for a ban with no end', async () => {
    const ends: (number | null)[] = [];
    const storage = storageFrom({
      update: async ({ change }) => {
        const { result, expiresAt } = change({ text: undefined, now: 1_000 });
        ends.push(expiresAt);
        return result;
      },
    });
    await storage.put({ key, ttlMs: 500 });
    await storage.put({ key });
    assert.deepEqual(ends, [1_500, null]);
  });
});
