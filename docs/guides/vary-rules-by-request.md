# Vary rules by request

Rules can depend on what is asked and who is asking, such as a stricter limit for a large payment. Any field, at any depth, can be a value, a promise, or a function that takes `{ intent, signals }`. A function can be async.

## Change one field

Declare the actions first, so that TypeScript knows what each one's metadata holds. See [types](../reference/types.md).

```ts
declare module '@diegoaltoworks/guard' {
  interface Actions {
    withdraw: { resource: 'account'; metadata: { amount: number } };
    cancel: { resource: 'order' };
  }
}
```

```ts
strategies: {
  withdraw: {
    level: 'sensitive',
    limits: [{ per: 'device', max: ({ intent }) => (intent.metadata.amount > 500 ? 1 : 5), window: '1h' }],
    challenge: {
      by: ({ intent }) => (intent.metadata.amount > 500 ? 'smsCode' : 'emailCode'),
    },
  },
}
```

## Choose the whole strategy

Use this when the choice needs a lookup. It runs once for each call, however many fields depend on it.

```ts
strategies: {
  cancel: async ({ intent }) => {
    const order = await orders.find({ number: intent.subject });
    return order.shipsToday ? strict : normal;
  },
}
```

## A function or a promise

| Write      | It is worked out                                                       |
| ---------- | ---------------------------------------------------------------------- |
| A value    | Once, and checked at startup                                           |
| A promise  | Once, then fixed. If it fails, the action is refused until you restart |
| A function | On every call: `request`, `respond`, `redeem` and `reportFailure`      |

For something loaded at startup, await it before `createGuard`. A mistake then stops the app, not a user.

## Four rules

1. **Decide the level from facts that hold still.** The function runs again at `redeem`. If it now says `open`, no grant is needed. Use the resource, subject, action and metadata, or your own records. Never use a signal or anything else the caller can change between calls.
2. **Vary `max`, not `window`.** Each window keeps its own count, so a window that depends on the amount starts a separate count for each amount.
3. **Be quick.** Every call waits for these functions. Fields are worked out side by side, but a slow lookup is still a slow guard. Cache it, and give it a timeout.
4. **Decide what a failure means.** If a function throws, or returns something invalid, the guard refuses. To fall back instead, catch the error and return your safe strategy.

## Closing an action still works

`mode` is worked out before anything else. If it says `off` or `closed`, no other function runs. You can close an action while the database behind its other fields is down.

## What stays plain

The intent and the signals take values, not functions. They are the input that everything else is worked out from, and the intent is hashed to tie a code to one action.

## Test it

A strategy with functions cannot be checked at startup, so a typing error shows up as a refused call and a `strategy_error` event. Test each branch.

## Next

- [Change rules live](change-rules-live.md): flags, modes and failures.
- [Configuration](../reference/configuration.md): every field.
