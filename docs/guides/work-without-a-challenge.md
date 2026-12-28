# Work without a challenge

Some systems have no way to reach the user: no address on file and no authenticator app. Guard then works with limits alone. This page shows how to set that up, and what it covers.

![Within the limits, request allows the action and it runs. Over a limit, the result says how long to wait.](../../assets/diagrams/png/overview-nochallenge.png)

## What limits cover

| Traffic                             | With limits alone              |
| ----------------------------------- | ------------------------------ |
| One source, many tries              | Slowed, then blocked           |
| One source, many subjects           | Slowed, then blocked           |
| Many sources                        | Capped across the whole action |
| Correct details, within every limit | Allowed                        |

Limits control how often something happens. Confirming that the caller is the owner needs a challenge.

## Set it up

Use `open`, and leave `challenge` out:

```ts
const updateProfile: Strategy = {
  level: 'open',
  limits: [
    { per: 'device', max: 5, window: '1h', onHit: 'escalate' },
    { per: 'ip', max: 20, window: '1h', onHit: 'escalate' },
    { per: 'ip', count: 'distinct', max: 5, window: '1d', onHit: 'escalate' },
    { per: 'ip', count: 'failures', max: 10, window: '1h', onHit: 'escalate' },
    { per: 'action', max: 200, window: '1h' },
  ],
  escalation: {
    device: { steps: ['wait 1m', 'block 1h', 'ban 7d'] },
    ip: { steps: ['wait 1m', 'block 1h'] },
  },
};
```

- **Count different subjects per source.** Most people use only a few.
- **Report failures only you can see**, such as a wrong password, with [`reportFailure`](../strategies-and-limits.md#what-to-count).
- **Cap the whole action.** It covers all sources together. Set it above your busiest normal hour. When it is full, everyone waits, so alert before that.
- **Block an `ip`, but don't ban it.** Many people can share one.
- **Start in `observe`.** Compare what it would have refused with your real traffic, then switch to `enforce`.

Leave `onStorageError` out, so the action is refused while storage is down.

## Keep the subject available

`protect` needs a challenge, so it isn't available here. A `wait` or a block on the `subject` applies to everyone who uses it, including its owner. Use limits per source and per action instead.

## Add controls around the action

These are part of your own service:

- Show only part of a value.
- Delay a change, and let it be undone.
- Send large changes to a person to approve.
- Keep a record of what changed, and from where.

## Add a challenge later

If you can challenge users later, add a `challenge` and change `level` to `sensitive`. Your server then also calls `respond`, and the client needs somewhere to [enter the answer](build-the-client.md). If another service performs the action, have it call `redeem` from the start. That works without a grant until one is needed.

## What counts as a challenge

A challenge must prove that the caller is the owner. The guard trusts it that far: passing one lifts protection from the subject, and marks the device and address as known.

Facts that many people could know, such as a date of birth, don't prove that. Check them before you call the guard. See [Rules for any challenge](../reference/challenges.md#rules-for-any-challenge).
