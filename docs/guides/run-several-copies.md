# Run several copies

Copies of an app, or of the [guard service](run-guard-as-a-service.md), share one store. Limits, tries and grants stay exact across them, whichever copy answers. This page covers what is yours to set up.

## Give every copy the same settings

Use the same `secret`, `prefix`, rules and issuer secret in each one.

- **During a deployment**, old and new copies run side by side, and each applies its own rules. To change rules for all of them at once, [change them live](change-rules-live.md).
- **Changing the guard's `secret`** resets every count, block, ban, challenge and grant. While copies hold different ones, they don't see each other's.
- **Changing an issuer's secret** ends the codes already sent. They count as wrong answers, so do it at a quiet time. Users ask for another code.

## Set timeouts from the inside out

Each call waits for the ones inside it, so the outer one needs the longest timeout:

1. The store, such as 500 ms. [Storage](../reference/storage.md) shows how to set it.
2. The issuer or the message provider. `remoteIssuer` waits 5 seconds unless you set `timeoutMs`.
3. The guard. `timeoutMs` in `createGuard` covers one whole call: rules, storage, limiters and issuing. There is none unless you set it.
4. `remoteGuard`, which waits 5 seconds by default. Set it above the guard's.

If the outer one gives up first, the user is refused while a code is on its way to them.

When the guard's `timeoutMs` runs out, it answers as if storage were down: refused, or allowed for an open action with `onStorageError: 'allowed'`. Once a challenge is being issued, the answer is always refused. Once `respond` knows that a challenge was exchanged for a grant, it still allows. Work that had started is not undone, so a grant may be used up by a `redeem` that was refused, and the user is challenged again.

## What holds when something fails

- **A challenge gives at most one grant, and a grant is redeemed once.** Each is a single step in storage, so this holds if a server stops, is suspended or loses its connection.
- **Tries are never exceeded.** Each is taken in storage before the answer is checked.
- **Once `respond` knows that a challenge was exchanged for a grant, it allows.** What follows, such as clearing a penalty, can't change that. If it fails, the event has the outcome `allowed` and an `error`, and the user may be challenged again sooner.
- **If the reply is lost, so is the grant.** The user is challenged again.
- **When the guard can't finish an answer, it refuses.** After a full limit or a failure, the same answer can be sent again while tries are left. Otherwise the user asks for another challenge.
- **Copies of an answer that arrive together are each checked while tries are left.** At most one is allowed. Your provider and an [outside limiter](use-rate-limiter-flexible.md) are asked for each.

[Four promises](../decisions/four-promises.md) says why the line is drawn here.

The guard doesn't make your own action happen once. If a repeat would matter, give the action an idempotency key.

## Finish sending before a copy stops

A [discreet](../reference/configuration.md#challenge) challenge replies before the code is sent. Keep track of those sends, and wait for them when the copy is told to stop:

```ts
const sends = new Set<Promise<void>>();
const guard = createGuard({
  // ...
  background: ({ work }) => {
    sends.add(work);
    void work.then(() => sends.delete(work));
  },
});

process.once('SIGTERM', () => {
  server.close(() => void Promise.all(sends).then(() => process.exit(0)));
});
```

On a serverless platform, pass the work to `waitUntil` instead.

## Size the connections

The guard checks every signal you pass, and does so at the same time. With a database, one call can use a connection for each signal. Allow for that in the pool, and set a limit on how long a call waits for a connection.
