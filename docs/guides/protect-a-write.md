# Protect a write

Put the guard in the service that performs the write, so that every route to it is covered.

## Which protection

| Write                                 | Protection                                           |
| ------------------------------------- | ---------------------------------------------------- |
| Change contact details                | A code to the current contact, and a message to both |
| Make a payment                        | A code, and a limit on the total                     |
| Close the account, or cancel an order | A code, a limit on the total                         |
| Name, language, preferences           | Limits only                                          |

Contact details are a good place to start, because later codes go to them. Your provider sends the code to the address in your records. Until the change is made, that is the current one.

## Approve the exact action

```ts
resource: 'account',
subject: accountId,
action: 'withdraw',
metadata: { amount, toCard },
```

A different amount then needs another code, and the first code stops working. Say what the code approves in the message: "Use this code to withdraw 240 pounds to the card ending 1234."

If the subject can change in the meantime, add its version to `metadata`. A completed change then cancels every code sent before it.

## Check, then write

![After respond allows it, the server asks the payment provider to withdraw, with an idempotency key. If the reply is lost, it tries again with the same key, and nothing is paid twice.](../../assets/diagrams/png/overview-write.png)

If one place does everything, write as soon as `respond` allows it:

```ts
if (!(await guard.respond({ intent, signals, challenge })).allowed) return refuse(); // step 2
await withdraw(accountId, amount, { idempotencyKey: withdrawalId }); // step 4, and step 6 if it is repeated
```

If another service performs the write, it calls `redeem` with the grant it was passed:

```ts
if (!(await guard.redeem({ intent, signals, grant })).allowed) return refuse();
await withdraw(accountId, amount, { idempotencyKey: withdrawalId });
```

Each lets one call through, even if twenty arrive together. That is not idempotency. If a payment times out, you do not know whether it happened, so keep a key on the write. See [Where each call runs](../how-it-works.md#where-each-call-runs).

## Limit the total

A limit per `action` counts everyone together. Use `wait` with a queue for a steady rate, or `escalate` with a block to pause the action when the total is reached. See [Protect an email change](protect-an-email-change.md) and [examples/change-email.ts](../../examples/change-email.ts).

## Run it without manual steps

| Step            | Setting                                                 |
| --------------- | ------------------------------------------------------- |
| Process a queue | A limit per `action`, with `wait`                       |
| Lift a ban      | Give it an end: `ban 30d`                               |
| Tell the user   | Send a message to the contact on file after each change |
