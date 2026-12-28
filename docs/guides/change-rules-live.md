# Change rules live

You can change any part of an action's rules from your flag service, without a deployment.

## Start with a mode

| `mode`    | What happens                                               | Use it to                     |
| --------- | ---------------------------------------------------------- | ----------------------------- |
| `enforce` | The rules apply                                            | Run normally. The default     |
| `observe` | Everyone gets through. Events say what would have happened | Try limits on real traffic    |
| `off`     | Everyone gets through. Nothing is checked                  | Take the guard out of the way |
| `closed`  | Everyone is refused                                        | Stop an action at once        |

Go from `observe` to `enforce`, one action at a time. Observing keeps its own state, so its blocks and strikes never touch a strategy that enforces.

`observe` and `off` leave a sensitive action unprotected: `respond` and `redeem` let everyone through too. Restrict who can set them, and alert when `mode` is not `enforce`.

With `grants: 'always'`, a request that was allowed while the mode was `off` or `observe` has no grant. If you switch to `enforce` before it is redeemed, it is refused, and the user asks again.

## Drive it from flags

Keep safe defaults in code. Let a flag replace any field.

```ts
const guard = createGuard({
  // ...
  challenges: { emailCode, smsCode },
  strategies: openFeatureStrategies({
    defaults: {
      changeEmail: {
        level: 'sensitive',
        limits: [{ per: 'device', max: 5, window: '1h' }],
        challenge: { by: 'emailCode' },
      },
    },
    client: OpenFeature.getClient(),
  }),
});
```

The flag `guard.changeEmail` then holds the changes, as JSON:

```json
{ "mode": "closed" }
```

```json
{
  "limits": [{ "per": "device", "max": 2, "window": "1h" }],
  "challenge": { "by": "smsCode", "validFor": "2m" }
}
```

Each field replaces the default whole, so `limits` replaces every limit. Strategies stay plain JSON because `challenge.by` and `limiter` can name something registered in `challenges` or `limiters`.

[OpenFeature](https://openfeature.dev) is a common interface to flag services. For anything else, use `flaggedStrategies` with your own `read` function, or write a [strategies port](../reference/adapters.md#strategies).

## Different rules for different actions

For different rules within one action, see [Vary rules by request](vary-rules-by-request.md).

- Each action has its own strategy, under its own name.
- To share rules, use the same object for several actions.
- For a gradual rollout, target the flag by device.

## One set of calls

Handle both answers from `request`: allowed, and a challenge. If another service performs the action, it always calls `redeem`, with the grant if there is one. The strategy can then move between `open` and `sensitive` with no change to your code.

## When the flag service fails

1. The last good strategy for that action stays in force, so a closed action stays closed. This step is skipped when strategies differ by caller or intent (`varies`), as with `openFeatureStrategies`: one person's rules must never reach another.
2. Before any good strategy arrives, the defaults apply. They are checked at startup.
3. With neither, the guard refuses.

An invalid strategy counts as a failure, so a typing error is never applied. The guard copies and checks the rules on every call, so a change to an object that you return each time is checked too. Each failure emits `strategy_error`. The last good strategy is held in each process, so a restart goes back to the defaults. When several calls ask at once, the one that asked last is taken as the newest.

What is held is what `get` returned. If a field is a function, it is worked out again for each call. If that fails as well, the defaults apply, so return `mode` as a plain value.

Some flag clients hide a failure and return nothing. The guard then sees no changes, and the defaults apply. Choose defaults you would be happy to run during an outage.

The guard asks on every call. Use a client that answers from memory.

## Changing a strategy in mid-flow

- Counts belong to a limit's `per`, `count` and window. Changing the window starts a fresh count.
- A challenge already sent must be answered through the same challenge port. If you change `by`, people ask again once it ends.
- An answer is judged by the rules in force when it arrives: its tries, its limits and how long the grant lasts.
- What was counted when the challenge started is not counted again when it is passed. A new limit there counts from the next request.
- Blocks and bans already in force stay until they end or you lift them.
