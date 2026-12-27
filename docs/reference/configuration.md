# Configuration

Durations are text such as `30s`, `10m`, `1h` or `7d`, or a number of milliseconds.

## Guard

| Option                         | Default  | What it sets                                                                                                                                                    |
| ------------------------------ | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `storage`                      | required | Where state lives. See [Storage](storage.md)                                                                                                                    |
| `secret`                       | required | At least 32 characters. Hashes identifiers before they are stored                                                                                               |
| `strategies`                   | required | The rules for each action, by its name, [worked out on the fly](../guides/vary-rules-by-request.md) if you like. Or a [strategies port](adapters.md#strategies) |
| `challenges`                   | none     | Challenge ports that a strategy can name in `by`                                                                                                                |
| `limiters`                     | none     | Limiter ports that a limit can name in `limiter`                                                                                                                |
| `metrics`, `logger`, `onEvent` | none     | See [Metrics, logs and events](metrics.md)                                                                                                                      |
| `isBanned`                     | none     | A durable ban check, such as your database                                                                                                                      |
| `background`                   | none     | Keeps a background send alive on serverless platforms, such as `({ work }) => waitUntil(work)`                                                                  |
| `timeoutMs`                    | none     | How long one call may take in all, in milliseconds. See [Set timeouts](../guides/run-several-copies.md#set-timeouts-from-the-inside-out)                        |
| `prefix`                       | `guard`  | The start of every storage key                                                                                                                                  |

Changing `secret` resets every count, block, ban, challenge and grant.

## Strategy

| Option           | Default      | What it sets                                                                                                                                                                   |
| ---------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `mode`           | `enforce`    | `enforce`, `observe`, `off` or `closed`. See [Change rules live](../guides/change-rules-live.md)                                                                               |
| `level`          | required     | `open` or `sensitive`                                                                                                                                                          |
| `limits`         | required     | At least one                                                                                                                                                                   |
| `escalation`     | none         | A ladder for each signal name                                                                                                                                                  |
| `challenge`      | none         | Required when sensitive, and by a challenge step or `protect`                                                                                                                  |
| `grants`         | `challenged` | `always` gives a grant for every allowed `request`, and `redeem` then needs one. See [An open action in another service](../how-it-works.md#an-open-action-in-another-service) |
| `onStorageError` | `denied`     | An open strategy may use `allowed`, unless `grants` is `always`                                                                                                                |

## Limit

| Option       | Default    | What it sets                                                                                                               |
| ------------ | ---------- | -------------------------------------------------------------------------------------------------------------------------- |
| `per`        | required   | A signal, `ipAgent`, `subject` or `action`. [Refuses if it is missing](../guides/choose-what-to-pass.md#if-one-is-missing) |
| `max`        | required   | How many are allowed in the window                                                                                         |
| `window`     | required   | A rolling window                                                                                                           |
| `count`      | `attempts` | `attempts`, `distinct` or `failures`                                                                                       |
| `onHit`      | `wait`     | `wait`, `escalate` or `protect`. A `failures` limit cannot use `wait`                                                      |
| `protectFor` | the window | How long protection lasts                                                                                                  |
| `limiter`    | none       | A port or its name. Hands the counting to another library, in place of `max`, `window` and `count`                         |

A `distinct` subject counts from the last time it was seen, so one that keeps coming back keeps its place.

Storage keeps up to `max` entries for each one it counts, so avoid very large limits.

## Escalation

| Option        | Default    | What it sets                                                                                               |
| ------------- | ---------- | ---------------------------------------------------------------------------------------------------------- |
| `steps`       | required   | `wait 30s`, `challenge`, `block 1h`, `ban 30d` or `ban`, in any order                                      |
| `burst`       | 20 in `1m` | Ignored requests before a jump to the first block or ban. A number, or `{ max, window }`. `0` turns it off |
| `persist`     | 50 in `1h` | Requests that ignore a challenge before a strike. A number, or `{ max, window }`. `0` turns it off         |
| `forgetAfter` | `24h`      | How long strikes, and an unanswered challenge, are remembered                                              |
| `shared`      | `false`    | Shares strikes with other strategies that set it                                                           |

## Challenge

| Option             | Default                          | What it sets                                                                                       |
| ------------------ | -------------------------------- | -------------------------------------------------------------------------------------------------- |
| `by`               | required                         | A port or its name. Issues and verifies. See [Challenge](challenges.md)                            |
| `expires`          | `5m`                             | How long there is to answer                                                                        |
| `maxTries`         | 5                                | Answers allowed for one challenge                                                                  |
| `issues`           | 5 in `1h`                        | Challenges sent for one subject. See [Codes are shared out](../escalation.md#codes-are-shared-out) |
| `issues.perSource` | half, rounded up                 | How many of those one device or address may use                                                    |
| `validFor`         | `10m`                            | How long a grant lasts, with or without a challenge                                                |
| `discreet`         | open: `true`, sensitive: `false` | Reply the same way whether or not there was anyone to ask                                          |
