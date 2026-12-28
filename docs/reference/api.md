# API

## createGuard(options)

Returns a guard. It throws on an unsafe or incomplete configuration, so a mistake stops the app at startup. The options are in [Configuration](configuration.md).

## Methods

| Method                                                     | Returns     | Notes                                                                                                    |
| ---------------------------------------------------------- | ----------- | -------------------------------------------------------------------------------------------------------- |
| `request({ intent, signals?, challenge?, grant? })`        | `Result`    | Counts the attempt. May issue a challenge. Returns a `grant` too with `grants: 'always'`                 |
| `respond({ intent, signals?, challenge: { id, answer } })` | `Result`    | A right answer returns a `grant`. Fails if there is nothing to verify                                    |
| `redeem({ intent, signals?, grant? })`                     | `Result`    | For a service that acts on another's behalf. When a grant is needed or sent, exactly one call is allowed |
| `run({ intent, signals?, challenge?, act })`               | `RunResult` | A shortcut. `respond` if there is an answer, or `request` if not, then `redeem`, then `act`              |
| `reportFailure({ intent, signals? })`                      | nothing     | For failures only your app can see. Does not throw when storage is down                                  |
| `ban({ signal, value, duration? })`                        | nothing     | No duration means until `unban`                                                                          |
| `unban({ signal, value })`                                 | nothing     |                                                                                                          |
| `block({ signal, value, duration })`                       | nothing     | Applies to every strategy                                                                                |
| `unblock({ signal, value })`                               | nothing     |                                                                                                          |

Everything takes one object with named fields, so nothing depends on order. `challenge` and `grant` come from an earlier result. See [Carry the challenge](../guides/carry-the-challenge.md).

`signal` is one of your signal names, or `subject` with a value such as `account:user-42`, or `action` with an action's name.

An action with no strategy, an intent missing a required field, or one with a field that does not belong, throws. `ban`, `unban`, `block` and `unblock` throw when storage is down, or when `timeoutMs` runs out first. The ban may still have been set, so set it again.

## run

A shortcut for the separate calls. See [How it works](../how-it-works.md#the-shortcut-run).

`act` is whatever you are protecting: a read, a change or a delete. It runs only when both `respond` or `request`, and then `redeem`, allowed it. `run` waits for it.

A refusal looks the same as from any other call. When it was allowed, you get `{ allowed: true, result }`, and `result` is what `act` returned. Do not send that straight to a client unless all of it is meant for them.

- If `act` throws, `run` throws the same error. The grant is already used, so the caller must be challenged again.
- `redeem` always refuses when storage is down, so `run` does too, even with `onStorageError: 'allowed'`. For an open action that must carry on, call `request` alone.
- It is for one app that both asks and acts. If another service acts, or [guard is a service](guard-service.md), use the separate calls.
- It is not idempotency. See [Protect a write](../guides/protect-a-write.md#check-then-write).

## Intent

| Field      | Required | What it is                                                                                             |
| ---------- | -------- | ------------------------------------------------------------------------------------------------------ |
| `resource` | yes      | The kind of thing: `account`, `order`. Fixed names, never ids                                          |
| `subject`  | yes      | Which one, as text. A reference on two resources is two subjects                                       |
| `action`   | yes      | What is being done: `changeEmail`, `withdraw`. Picks the strategy. Fixed names, never ids              |
| `metadata` | no       | The particulars that must not change: `{ newEmail: 'new@example.com' }`. A code approves exactly these |

`metadata` must be plain JSON. The guard hashes it and never stores it, and the order of its fields does not matter. Anything else, such as `undefined` or a `Date`, throws, because a value that vanished would not be protected. Your challenge port receives it, so the message can say what is being approved.

## Beside the intent

None of this is part of what is approved, so it may change between calls. Signals are hashed only to name what is kept in storage.

| Field              | Required                     | What it is                                                                                                                                            |
| ------------------ | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `signals`          | if named                     | Who is asking: `device`, `ip`, `userAgent`, `hostname`, `client`, `channel`, or your own. See [Choose what to pass](../guides/choose-what-to-pass.md) |
| `correlationId`    | no                           | Copied to events and logs                                                                                                                             |
| `challenge.id`     | after a challenge            | From the result that asked for it. See [Carry the challenge](../guides/carry-the-challenge.md)                                                        |
| `challenge.answer` | in `respond`                 | What the person gave, such as the code they typed                                                                                                     |
| `grant`            | in `redeem`, if there is one | From the allowed result. In `request`, one from `respond` means there is no second challenge                                                          |

Build the same intent again for `request`, `respond` and `redeem`.

## Result

| `allowed` | Comes with           | Meaning                                                         |
| --------- | -------------------- | --------------------------------------------------------------- |
| `false`   | `challenge: { id }`  | An answer is needed. Send it back as `{ ...challenge, answer }` |
| `false`   | `retryAfter`         | Try again after that many seconds                               |
| `false`   | neither              | Stop                                                            |
| `true`    | `grant: { id }`      | Go on. If another service acts, pass it the grant to `redeem`   |
| `true`    | `result`, from `run` | It is done. This is what `act` returned                         |
| `true`    | nothing else         | Go on                                                           |

A refusal can go to the client as it is. Take the `grant` out of an allowed one first. A result never says more than this. The cause is in the [events](metrics.md).
