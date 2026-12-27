# Protect an email change

A worked example, from the first rule to live operation. Each step adds one part of the guard and says what it does. The numbers are placeholders: choose yours from your own traffic.

![The change is confirmed with a code and added to a queue. A worker calls request for each queued change, and applies it once allowed.](../../assets/diagrams/png/overview-emailchange.png)

## 1. Confirm with the owner

```ts
changeEmail: {
  level: 'sensitive',
  limits: [{ per: 'device', max: 5, window: '1h' }],
  challenge: { by: emailCode, validFor: '3m' },
},
```

Each change needs a code, sent to the address already on the account. The new address becomes the contact only once the change is confirmed.

## 2. One confirmation, one change

```ts
const metadata = { newEmail };

if (!(await guard.respond({ intent: { ...intent, metadata }, signals, challenge })).allowed)
  return refuse(); // step 3
await emailQueue.add({ id: changeId, accountId: account.id, newEmail }); // step 5
```

The code is tied to the account and the exact new address, and works once. The change joins the queue as soon as it is confirmed.

## 3. Apply changes at a steady rate

```ts
applyEmail: {
  level: 'open',
  limits: [{ per: 'action', max: 100, window: '1h', onHit: 'wait' }],
},
```

A worker calls `request` for each queued change, with the action `applyEmail` (step 7). When the result has a `retryAfter`, it tries again after that. Only confirmed changes reach the queue, so only those count.

## 4. Pause it when you need to

Set the flags for `changeEmail` and `applyEmail` to `closed`:

```json
{ "mode": "closed" }
```

Both actions pause at the next call, with no deployment. Remove the flags to resume. `closed` refuses every call, and `off` allows every call. See [Change rules live](change-rules-live.md).

## 5. Watch the total

Alert when `guard.decisions` for the action is outside its normal range. See [what to alert on](../reference/metrics.md#worth-alerting-on).

## What your service does

- **Raise the limit before a planned campaign** that asks users to update their address.
- **Give each change an id**, and do nothing if it has already been applied. A job can run twice.
- **Tell the previous address** that the change was made.

The whole thing is in [examples/change-email.ts](../../examples/change-email.ts).
