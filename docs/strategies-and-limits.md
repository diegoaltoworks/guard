# Strategies and limits

A strategy is the rules for one action. The action's name picks it.

## Levels

- **`open`**: allowed once bans, blocks and limits are clear.
- **`sensitive`**: also needs a challenge to be passed.

An open strategy never challenges, unless you give it a `challenge` and something that asks for one: an escalation step, or `protect`. If you have no way to challenge anyone, read [Work without a challenge](guides/work-without-a-challenge.md).

## What to count per

Each limit says what it counts per. Each has its own counter, and any one of them can stop the request.

| `per`                        | Good for                       | Weakness                   |
| ---------------------------- | ------------------------------ | -------------------------- |
| `device`, a cookie you issue | One person                     | Easily deleted             |
| `ip`                         | A source that drops cookies    | Shared by many people      |
| `ipAgent`, both together     | One client on a shared address | Changes when either does   |
| `subject`                    | One account or order           | Use `protect`, not a block |
| `action`                     | Everyone doing this action     | Affects everyone           |

`subject` and `action` are always there. `ipAgent` is made for you. The rest are signals: see [Choose what to pass](guides/choose-what-to-pass.md). When a signal that a limit names is missing, the guard refuses.

## What to count

| `count`    | Counts                                                   |
| ---------- | -------------------------------------------------------- |
| `attempts` | Every request                                            |
| `distinct` | Different subjects only, each from when it was last seen |
| `failures` | Each failed `respond`, and each `reportFailure`          |

A failed `respond` counts by itself. Use `reportFailure` only after the guard allowed it and your own check then failed, such as a wrong password.

## What a full limit does

| `onHit`    | Effect                                                   |
| ---------- | -------------------------------------------------------- |
| `wait`     | Refused until there is room. No lasting effect           |
| `escalate` | A strike. See [Escalation](escalation.md)                |
| `protect`  | Nobody is refused. Everyone must pass a challenge for it |

## Choosing limits

| To limit                    | Use                                             |
| --------------------------- | ----------------------------------------------- |
| One source, many subjects   | `distinct` per device, or per IP and user agent |
| Many sources, one subject   | `failures` per `subject`, with `protect`        |
| Many sources, many subjects | `failures` per `action`, with `protect`         |

A blocked source never reaches your lookup, so it adds no failures to a subject. Limits count requests and failures. To confirm who is asking, make the action `sensitive`.

## Discreet challenges

On an open strategy, the reply has a `challenge` whether or not the caller's details were right. Only the real owner is sent anything. Tell callers "if those details match, we have sent a code".

Put the detail to check, such as a postcode, in `metadata`. Your provider checks it, and returns `false` when it is wrong. The guard replies the same way, and does not count it against the owner's allowance. See [examples/order.ts](../examples/order.ts) and [examples/login.ts](../examples/login.ts).
