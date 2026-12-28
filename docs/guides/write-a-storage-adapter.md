# Write a storage adapter

There are adapters for memory, Redis, Postgres, MySQL, MongoDB, DynamoDB and SQLite: see [Storage](../reference/storage.md). For anything else, you write **one function**. The rules for limits, escalation and grants come with the package.

## Will my store do?

It must be able to **change one record while nobody else can**. That is what makes a limit exact, and a grant work once.

| Your store can                                                  | Write                                                    |
| --------------------------------------------------------------- | -------------------------------------------------------- |
| Lock a record, or run a transaction that does                   | [`update`](#lock-a-record)                               |
| Refuse to overwrite a record that has changed since you read it | [`read` and `save`](#refuse-to-overwrite)                |
| Only read and write, as a plain cache does                      | **It won't do.** Two calls at once would both be allowed |
| Answer with old data, and nothing newer                         | **It won't do**                                          |

## Lock a record

`update` runs one step with the record locked:

```ts
import { storageFrom } from '@diegoaltoworks/guard/storage';

const storage = storageFrom({
  update: ({ id, change }) =>
    myStore.locked(id, async (record) => {
      const { result, text, expiresAt } = change({ text: record.text, now: Date.now() });
      if (text !== undefined) await record.write({ text, expiresAt });
      return result;
    }),
});
```

- `text` is all that you keep: a string, under `id`. Give `undefined` if there is no record yet.
- If `change` gives back no `text`, nothing changed, so there is nothing to write.
- `expiresAt` is when you may delete the record, in milliseconds. It is null if the record holds a ban with no end.
- `change` has no side effects, so you may run it again.
- **You may look before you lock.** Read the record plainly and call `change`. If it gives back no `text`, return its `result`. Otherwise lock, read again and call `change` again. The plain read must see everything already committed.
- **The lock must also hold for a record that doesn't exist yet.** In SQL, `SELECT ... FOR UPDATE` doesn't do that. The [Postgres adapter](../../src/adapters/postgres.ts) shows a way.

## Refuse to overwrite

If your store can't lock, `byVersion` does the trying again:

```ts
import { byVersion, storageFrom } from '@diegoaltoworks/guard/storage';

const storage = storageFrom({
  update: byVersion({
    // The latest one, never a copy that may be behind
    read: ({ id }) => myStore.get(id),
    // Only if the version is still `was`, or if there is none when `was` is undefined. False if not
    save: ({ id, was, text, version, expiresAt }) =>
      myStore.putIf({ id, was, text, version, expiresAt }),
  }),
});
```

The check and the write must be one operation in the store. It gives up after `timeoutMs`, and the guard treats that as storage being down.

## Prove it

Run the tests that the package's own adapters pass:

```ts
import { storageContract } from '@diegoaltoworks/guard/testing';

storageContract({ name: 'my store', open: () => myStorage(newConnection()) });
```

Run it with `node --test`, against a real store of the kind you deploy. `open` is called twice. Give each its own connection, so the parallel tests compete for real.

## Rules to keep

- **Throw when something fails.** Never return a guess. The guard decides what a failure means.
- **Set a timeout.** Without one, a store that hangs makes every call hang, unless the guard has a `timeoutMs`.
- **Use one clock.** Prefer the store's. If you use the server's, keep all servers in sync.
- **Confirm a write only when it is safe.** One that a failover can lose can bring back a used grant.

A record holds one entry for each request inside a window. Check your store's limit on size, and avoid a very large `max`.
