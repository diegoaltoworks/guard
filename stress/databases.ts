/** Every store the package has an adapter for, opened by a target that can be sent to another process. */
import { DynamoDB } from '@aws-sdk/client-dynamodb';
import type { AttributeValue } from '@aws-sdk/client-dynamodb';
import { Cluster, Redis } from 'ioredis';
import { MongoClient } from 'mongodb';
import mysql from 'mysql2/promise';
import pg from 'pg';
import { dynamoStorage } from '../src/adapters/dynamodb.js';
import { mongoStorage } from '../src/adapters/mongodb.js';
import type { GuardRecord } from '../src/adapters/mongodb.js';
import { mysqlStorage } from '../src/adapters/mysql.js';
import { postgresStorage } from '../src/adapters/postgres.js';
import { fromIoredis, redisStorage } from '../src/adapters/redis.js';
import { sqliteStorage } from '../src/adapters/sqlite.js';
import type { StoragePort } from '../src/index.js';

export type Target =
  | { readonly kind: 'redis'; readonly ports: readonly number[]; readonly cluster: boolean }
  | {
      readonly kind: 'postgres' | 'mysql' | 'mongodb' | 'dynamodb' | 'sqlite';
      readonly url: string;
    };
interface Opened {
  readonly storage: StoragePort;
  readonly close: () => Promise<unknown>;
  readonly ready: () => Promise<unknown>;
}

const TABLE = 'guard_state';
const COUNT = `SELECT COUNT(*) AS total, COUNT(*) - COUNT(expires_at) AS endless FROM ${TABLE}`;
const toCounts = (row: unknown) => {
  const { total, endless } = row as { total: unknown; endless: unknown };
  return { all: Number(total), forever: Number(endless) };
};
const openDynamo = (url: string) =>
  new DynamoDB({
    endpoint: url,
    region: 'local',
    credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
  });
const ignore = () => undefined;

/** `timeoutMs` is how long to wait for the store. The guard has no timeout of its own. */
export async function openStore({
  target,
  timeoutMs,
}: {
  target: Target;
  timeoutMs: number;
}): Promise<Opened> {
  switch (target.kind) {
    case 'redis': {
      const options = {
        commandTimeout: timeoutMs,
        maxRetriesPerRequest: 1,
        retryStrategy: () => 100,
      };
      const client = target.cluster
        ? new Cluster(
            target.ports.map((port) => ({ host: '127.0.0.1', port })),
            { redisOptions: options, clusterRetryStrategy: () => 100 },
          )
        : new Redis({ ...options, host: '127.0.0.1', port: target.ports[0] ?? 0 });
      client.on('error', ignore);
      return {
        storage: redisStorage({ run: fromIoredis({ client }) }),
        ready: () => client.ping(),
        close: async () => client.disconnect(),
      };
    }
    case 'postgres': {
      const pool = new pg.Pool({
        connectionString: target.url,
        max: 10,
        connectionTimeoutMillis: timeoutMs,
        query_timeout: timeoutMs,
      });
      pool.on('error', ignore);
      return {
        storage: postgresStorage({ pool, table: TABLE }),
        ready: () => pool.query('SELECT 1'),
        close: () => pool.end(),
      };
    }
    case 'mysql': {
      const pool = mysql.createPool({
        uri: target.url,
        connectionLimit: 10,
        connectTimeout: timeoutMs,
      });
      return {
        storage: mysqlStorage({ pool, table: TABLE, timeoutMs }),
        ready: () => pool.query('SELECT 1'),
        close: () => pool.end(),
      };
    }
    case 'mongodb': {
      const client = new MongoClient(target.url, {
        socketTimeoutMS: timeoutMs,
        connectTimeoutMS: timeoutMs,
        serverSelectionTimeoutMS: timeoutMs,
      });
      const collection = client.db().collection<GuardRecord>(TABLE);
      return {
        storage: mongoStorage({ collection, timeoutMs }),
        ready: () => client.db().command({ ping: 1 }),
        close: () => client.close(),
      };
    }
    case 'dynamodb': {
      const client = new DynamoDB({
        endpoint: target.url,
        region: 'local',
        credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
        maxAttempts: 1,
        requestHandler: {
          requestTimeout: timeoutMs,
          connectionTimeout: timeoutMs,
          throwOnRequestTimeout: true,
        },
      });
      return {
        storage: dynamoStorage({ client, table: TABLE, timeoutMs }),
        ready: () => client.listTables({}),
        close: async () => client.destroy(),
      };
    }
    case 'sqlite': {
      const { DatabaseSync } = await import('node:sqlite');
      const db = new DatabaseSync(target.url);
      db.exec(`PRAGMA busy_timeout = ${timeoutMs}; PRAGMA journal_mode = WAL`);
      return {
        storage: sqliteStorage({ db, table: TABLE }),
        ready: async () => undefined,
        close: async () => db.close(),
      };
    }
  }
}

/** Makes the table, as a migration would. Run it on a database for tests only. */
export async function prepare({ kind, url }: Exclude<Target, { kind: 'redis' }>) {
  switch (kind) {
    case 'postgres': {
      const client = new pg.Client({ connectionString: url });
      await client.connect();
      await client.query(
        `CREATE TABLE IF NOT EXISTS ${TABLE} (id text PRIMARY KEY, state text, expires_at bigint)`,
      );
      return client.end();
    }
    case 'mysql': {
      const connection = await mysql.createConnection({ uri: url });
      await connection.query(
        `CREATE TABLE IF NOT EXISTS ${TABLE} (id varchar(191) PRIMARY KEY, state longtext, expires_at bigint) ENGINE = InnoDB`,
      );
      return connection.end();
    }
    case 'mongodb': {
      const client = new MongoClient(url);
      await client.db().collection(TABLE).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
      return client.close();
    }
    case 'dynamodb': {
      const client = openDynamo(url);
      await client
        .createTable({
          TableName: TABLE,
          BillingMode: 'PAY_PER_REQUEST',
          AttributeDefinitions: [{ AttributeName: 'id', AttributeType: 'S' }],
          KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }],
        })
        .catch((error: unknown) => {
          if (!(error instanceof Error) || error.name !== 'ResourceInUseException') throw error;
        });
      client.destroy();
      return;
    }
    case 'sqlite': {
      const { DatabaseSync } = await import('node:sqlite');
      const db = new DatabaseSync(url);
      db.exec(
        `PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS ${TABLE} (id TEXT PRIMARY KEY, state TEXT NOT NULL, expires_at INTEGER)`,
      );
      db.close();
      return;
    }
  }
}

/** How many records there are, and how many of them would never expire. */
export async function countRecords(
  target: Target,
): Promise<{ readonly all: number; readonly forever: number }> {
  switch (target.kind) {
    case 'redis': {
      const client = new Redis({ host: '127.0.0.1', port: target.ports[0] ?? 0 });
      const found = { all: 0, forever: 0 };
      for await (const keys of client.scanStream({ count: 1_000 }) as AsyncIterable<string[]>) {
        const pipeline = client.pipeline();
        keys.forEach((key) => pipeline.pttl(key));
        for (const [, ttl] of (await pipeline.exec()) ?? []) {
          found.all++;
          if (ttl === -1) found.forever++;
        }
      }
      client.disconnect();
      return found;
    }
    case 'postgres': {
      const client = new pg.Client({ connectionString: target.url });
      await client.connect();
      const { rows } = await client.query(COUNT);
      await client.end();
      return toCounts(rows[0]);
    }
    case 'mysql': {
      const connection = await mysql.createConnection({ uri: target.url });
      const [rows] = await connection.query(COUNT);
      await connection.end();
      return toCounts((rows as unknown[])[0]);
    }
    case 'mongodb': {
      const client = new MongoClient(target.url);
      const collection = client.db().collection(TABLE);
      const all = await collection.countDocuments({});
      const forever = await collection.countDocuments({ expiresAt: null });
      await client.close();
      return { all, forever };
    }
    case 'dynamodb': {
      const client = openDynamo(target.url);
      const found = { all: 0, forever: 0 };
      let from: Record<string, AttributeValue> | undefined;
      do {
        const page = await client.scan({
          TableName: TABLE,
          ProjectionExpression: 'id, expiresAt',
          ExclusiveStartKey: from,
        });
        for (const item of page.Items ?? []) {
          found.all++;
          if (!item['expiresAt']) found.forever++;
        }
        from = page.LastEvaluatedKey;
      } while (from);
      client.destroy();
      return found;
    }
    case 'sqlite': {
      const { DatabaseSync } = await import('node:sqlite');
      const db = new DatabaseSync(target.url);
      const row = db.prepare(COUNT).get();
      db.close();
      return toCounts(row);
    }
  }
}

/** Where `compose.yml` puts them. Set a variable to use another one. */
export const databases = {
  postgres: process.env.POSTGRES_URL ?? 'postgres://postgres:guard@127.0.0.1:55432/guard',
  mysql: process.env.MYSQL_URL ?? 'mysql://root:guard@127.0.0.1:53306/guard',
  // Direct, or the client would go around the wire that the tests cut.
  mongodb: process.env.MONGODB_URL ?? 'mongodb://127.0.0.1:57017/guard?directConnection=true',
  dynamodb: process.env.DYNAMODB_URL ?? 'http://127.0.0.1:58000',
} as const;

export const kinds = ['sqlite', 'postgres', 'mysql', 'mongodb', 'dynamodb'] as const;
export type Kind = (typeof kinds)[number];

/** The one that STRESS_ONLY names. A wrong name must not look like a pass. */
export function readStressOnly<K extends string>(names: readonly K[]): K | undefined {
  const only = process.env.STRESS_ONLY;
  if (!only) return undefined;
  const found = names.find((name) => name === only);
  if (!found) throw new Error(`STRESS_ONLY is one of ${names.join(', ')}`);
  return found;
}
