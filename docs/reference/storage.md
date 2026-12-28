# Storage

Storage holds the counts, blocks, challenges and grants. You pass a client you already have, and the adapter does the rest.

| You run                          | Use                                                                  |
| -------------------------------- | -------------------------------------------------------------------- |
| One process, or tests            | `memoryStorage`                                                      |
| Several servers                  | `redisStorage`, unless you have a reason not to                      |
| Several servers, with no Redis   | `postgresStorage`, `mysqlStorage`, `mongoStorage` or `dynamoStorage` |
| Several processes on one machine | `sqliteStorage`                                                      |

For any other store, [write an adapter](../guides/write-a-storage-adapter.md).

## Redis

Give your client a timeout. Without one, a Redis that hangs makes every call hang too, and `onStorageError` never applies:

```ts
const client = new Redis(url, { commandTimeout: 500, maxRetriesPerRequest: 1 });
```

- **Set `maxmemory-policy noeviction`**, and alert on memory. Any other setting can drop counts and bans without a word. When Redis is full, the guard gets an error and a sensitive action is refused.
- **Turn on the append-only file.** Without it, a restart forgets every count, block and ban. With `appendfsync always`, a crash loses nothing Redis had confirmed.
- **Give each app its own `prefix`** if apps share a Redis. With the same `secret` and `prefix`, they share counts and bans.
- **Plan for failover.** See [Security](../../SECURITY.md#what-it-does-not-do).

A Redis Cluster works too: pass an ioredis `Cluster` to `fromIoredis`.

## Other databases

Each keeps one record for each thing it counts, and changes it in one atomic step. They write on nearly every request, and calls that change the same record wait for each other. A limit per `action` is one record for everyone, so it is the first to get busy.

A signal that nothing counts is only read. What that costs depends on the store:

| Store             | A read that changes nothing                                                                                                       |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Postgres, MySQL   | One plain query. It takes no lock, and waits for none                                                                             |
| SQLite            | It never waits for a turn to write, but in the default journal mode it can wait for a commit. Turn on `WAL` to avoid that         |
| MongoDB, DynamoDB | One read, with no write. Calls in one process about the same record take turns in batches, so it can wait for the batch before it |

In all of them, a change to the same record still waits its turn.

**You create the table, once, in your own migration.** The guard never creates or alters one, so its database user only needs to read, insert and update rows. MongoDB makes the collection by itself, and needs only the index. All of them take a different name as `table`, except MongoDB, where you pass the collection.

### Postgres

Create the table, then pass a pool from `pg`:

```sql
CREATE TABLE guard_state (id text PRIMARY KEY, state text, expires_at bigint);
```

```ts
const pool = new Pool({ connectionString, connectionTimeoutMillis: 1000, query_timeout: 1000 });
pool.on('error', (error) => log.error(error));
const storage = postgresStorage({ pool });
```

### MySQL

Create the table, then pass a pool from `mysql2/promise`. `timeoutMs` is how long it waits for each answer:

```sql
CREATE TABLE guard_state (id varchar(191) PRIMARY KEY, state longtext, expires_at bigint) ENGINE = InnoDB;
```

```ts
const storage = mysqlStorage({
  pool: mysql.createPool({ uri, connectTimeout: 1000 }),
  timeoutMs: 1000,
});
```

Leave `autocommit` on, as it is by default. With it off, the guard still answers correctly, but it locks a record even to read it.

### MongoDB

Pass a collection from `mongodb`. Every write waits for a majority of servers, so a failover doesn't lose it:

```ts
const client = new MongoClient(uri, {
  socketTimeoutMS: 1000,
  connectTimeoutMS: 1000,
  serverSelectionTimeoutMS: 1000,
});
const collection = client.db().collection<GuardRecord>('guard_state');
await collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }); // once, in a migration
const storage = mongoStorage({ collection });
```

### DynamoDB

Pass a client from `@aws-sdk/client-dynamodb`. The table's partition key is `id`, a string. Turn on time to live for `expiresAt`:

```ts
const client = new DynamoDB({
  requestHandler: { requestTimeout: 1000, connectionTimeout: 1000, throwOnRequestTimeout: true },
});
const storage = dynamoStorage({ client });
```

DynamoDB caps the size of an item, and the writes to one item. Avoid a large `max`, and a limit per `action` that many callers share.

### SQLite

Pass a database from `node:sqlite`. Give it a connection of its own:

```sql
CREATE TABLE guard_state (id TEXT PRIMARY KEY, state TEXT NOT NULL, expires_at INTEGER);
```

```ts
const db = new DatabaseSync('guard.db');
db.exec('PRAGMA busy_timeout = 1000; PRAGMA journal_mode = WAL');
const storage = sqliteStorage({ db });
```

It works on the main thread, so a wait for another process holds up everything else in yours. Never put the file on a network drive.

### For all of them

- **Connect to the primary**, never to a copy that may be behind. If something in between shares out reads, such as a proxy that splits them from writes, turn that off for the guard.
- **Allow several connections for each call:** one for each signal you pass. See [Run several copies](../guides/run-several-copies.md#size-the-connections).

- **Set timeouts**, as above, and [`timeoutMs`](../guides/run-several-copies.md#set-timeouts-from-the-inside-out) for the call as a whole.
- **Clear out old rows on a schedule** in Postgres, MySQL and SQLite: delete where `expires_at` is in the past, in milliseconds. Leave those where it is null: they hold a ban with no end.
- **Keep the clocks in sync** if you use MongoDB, DynamoDB or SQLite. They go by your server's clock. The others go by the database's.
- **Copies can be behind.** If a database fails over to a copy that had not caught up, a used grant can come back, as with Redis. Ask Postgres and MySQL to wait for a copy to confirm.
