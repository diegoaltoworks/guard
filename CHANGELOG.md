# Changelog

## 0.2.1

What is kept in storage has not changed, so this is safe to run beside 0.2.0 and 0.1.6. Each copy answers by the rules of its own version until it is updated.

- **Redis:** an answer refused because no tries are left is not counted as a try, as in the other stores. It shows only if live rules raise `maxTries` while a challenge is open
- **`storageContract`:** it checks this, so a storage adapter that you wrote may need the same change
- **Docs:** [four promises](https://github.com/diegoaltoworks/guard/blob/main/docs/decisions/four-promises.md) says more exactly what each one covers. Pages that still described remembered answers are corrected

## 0.2.0

What is kept in storage has not changed, so this is safe to run beside 0.1.6. [Four promises](https://github.com/diegoaltoworks/guard/blob/main/docs/decisions/four-promises.md) says what the guard guarantees, and which cases refuse instead.

**Before you upgrade:** remove `id` from any `LimiterPort` you wrote. An answer that waits for a full limit now uses a try.

- **Right answers:** once a challenge is exchanged for a grant, `respond` allows, even if a later storage call fails or `timeoutMs` runs out. The event then has the outcome `allowed` and an `error`, and is logged as `warn`. Before, the answer was refused and the challenge was gone
- **Fewer storage calls:** `respond` makes about half as many after an escalation. The guard no longer remembers right answers or takes answers in turns. One challenge still gives one grant, and tries are never exceeded
- **Answers that wait for a full limit:** each one uses a try. A provider that can check a code only once needs a new challenge afterwards
- **Outside limiters:** each right answer counts, so one that is sent again counts again
- **`LimiterPort`:** `id` is gone
- **Intents and signals:** each call works on its own copy, so changing the objects during a call has no effect on it
- **Docs:** [what holds when something fails](https://github.com/diegoaltoworks/guard/blob/main/docs/guides/run-several-copies.md#what-holds-when-something-fails), and which rules apply to a challenge that is already open

## 0.1.6

What is kept in storage has not changed, so this is safe to run beside 0.1.5. The fixes hold fully once every copy is updated.

- **Answers that arrive together:** answers to one challenge are now dealt with one at a time, on any server. Before, a duplicate of a right answer could count as wrong, and on the last try it ended the challenge for both. `respond` makes a few more storage calls because of it
- **Outside limiters and live rules:** if a limiter is replaced while a challenge is open, the new one is asked. Before, it was skipped if it had the same place in `limits`. A limiter is also asked again if the signal it counts has another value
- **Slow outside limiters:** a limiter that takes more than 5 seconds no longer lets the same challenge be counted again
- **`LimiterPort`:** a new optional field, `id`, says which limiter it is on any server. `fromRateLimiterFlexible` sets it from the key prefix and the limits
- **`background`:** if it throws, the answer stays the same. Before, a right answer could be refused after its grant was made
- **`storageContract`:** a timer that fires a moment early no longer fails the test of what counts from when it was last seen

## 0.1.5

There is no 0.1.4. What is kept in storage has not changed, so this is safe to run beside 0.1.3.

**Before you upgrade on MySQL:** if a proxy sends plain reads to a copy, turn that off for the guard. Its first read of a record is now a plain one, and it must reach the primary.

- **Live rules:** when answers from a strategies port arrive out of order, an older one no longer replaces a newer one as the last good strategy. Before, a change to `closed` could be lost if the port then failed
- **Waiting answers:** a right answer that finds a shared limit full uses up no tries, even on the last one, and works once there is room with any challenge port. Before, it could run out of tries, and `storedCode` and `memoryChallenge` had already deleted the code
- **Outside limiters:** one challenge counts once in a limiter that is asked when it is passed, however many times it is answered. Before, each right answer counted
- **`ChallengePort`:** a new optional method, `forget`, called once a challenge has been passed. `storedCode` now removes its row there, not in `verify`
- **`background`:** it also receives the work of `forget`
- **MySQL:** a check that changes nothing no longer locks its record, and takes one query. Callers who share a signal, such as `client`, no longer wait for each other because of it
- **SQLite:** a check that changes nothing no longer waits for a turn to write
- **`storageContract`:** a store that answers slowly no longer fails the tests of what expires, if what it answered was right
- **Docs:** [Storage](docs/reference/storage.md#other-databases) says, for each store, what a check that changes nothing costs

## 0.1.3

**Before you upgrade:** update every copy before you set `grants` in a flag, because older ones refuse a strategy with a field they don't know. If you wrote an adapter that implements the storage port itself, add `createGrant`, and run `storageContract` again. One made with `storageFrom` needs no change.

- **`redeem`:** a grant that is sent must be good, on any action. Before, an open action that no longer needed one accepted a grant that was used, too old or for another intent
- **`grants: 'always'`:** a new setting for a strategy. Every allowed `request` returns a grant, and `redeem` needs it, so a service that performs an open action can check that the guard allowed it. See [An open action in another service](docs/how-it-works.md#an-open-action-in-another-service)
- **Shared limits:** a source that is over its own limit and must pass a challenge no longer uses up the limits that others share. It counts towards them when it passes, and `respond` answers with `retryAfter` if one is full
- **`distinct`:** a subject counts from the last time it was seen, not the first. Before, more than `max` subjects could fall in one window
- **Protection:** an open action with no `challenge` carries on when its subject is protected by another action. Before, `request` allowed it and `redeem` refused
- **Strategies:** the guard keeps a frozen copy of what it has checked. Before, a live strategy that was changed in place was not checked again
- **`timeoutMs`:** a new option for `createGuard`, for one whole call. After that it answers as if storage were down
- **Events:** new details `grant_issued` and `timeout`
- **`examples/login.ts`:** one address with many wrong passwords now waits, longer each time

## 0.1.2

- **Redis:** a storage call that escalates with no steps now does nothing, as with every other store. Before, it wrote a ban with no end. A guard refuses such a strategy, so this only concerns code that calls the storage port itself
- **`storageContract`:** checks the same, so run it again if you wrote an adapter
- **Docs:** every code sample is compiled

## 0.1.1

Safe to run beside 0.1.0: what is kept in storage has not changed.

- **Postgres:** a check that changes nothing no longer locks its row. Callers who share a signal, such as `client`, no longer wait for each other because of it
- **Intent:** `subject` must be text. Before, an object was accepted, and every object counted as the same subject. A number now throws too
- **`ban` and `block`:** an invalid duration rejects the promise. The guard service answers 400, not 500
- **`remoteGuard` and `remoteIssuer`:** `timeoutMs` now covers `headers` too
- **`remoteGuard`:** an `onError` that fails no longer changes the answer. `HttpError` is exported, so you can check for it
- **Secrets and tokens:** one that isn't set now gives a clear message
- **Types:** `LiveGuardOptions` is exported
- **Docs:** a guide to [running several copies](docs/guides/run-several-copies.md), and which TypeScript settings to use

## 0.1.0

First version.

- **Three calls**: `request`, `respond` and `redeem`, and `run` as a shortcut for all of them
- **Limits** on attempts, on different subjects or on failures, in rolling windows
- **Escalation** for a source over its limits: wait, challenge, block, ban
- **Protection** for an account with too many failures, which stays available to its owner
- **One-time grants**, for when another service performs the action, tied to one subject, one action and its exact details
- **Storage** in Redis, Postgres, MySQL, MongoDB, DynamoDB, SQLite or memory, and a contract test for writing more
- **Challenges** from a local or remote issuer, or a code you store, and examples for remote delivery, SMS providers, authenticator apps and approvals
- **Guard as a service**: `guardService` puts a guard behind HTTP for many apps, each with its own token and calls, and `remoteGuard` calls it
- **Live rules**: `enforce`, `observe`, `off` and `closed`, from code or from OpenFeature
- **Metrics, logs and events**, with OpenTelemetry, Prometheus, pino and winston adapters
- **Strict types** for your own actions, signals and challenges
- An optional limiter through rate-limiter-flexible
- An example client and server for the browser
