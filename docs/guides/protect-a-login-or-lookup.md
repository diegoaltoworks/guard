# Protect a login or a lookup

These actions are `open`: most callers never see a challenge. Guard asks for one when an account has too many failures, or when a source goes over its limits.

They share two rules:

- **Report the failures only you can see.** Guard doesn't know that a password was wrong. Call `reportFailure`, so that it counts.
- **Give the same reply whether or not the details are right.** Guard does this for a `challenge`. Say "If those details match, we've sent a code."

## Login

![A wrong password is reported to the guard. After too many, a login gets a challenge, and a code is sent only if the password is right.](../../assets/diagrams/png/overview-login.png)

```ts
const result = challenge
  ? await guard.respond({ intent, signals, challenge }) // step 13
  : await guard.request({ intent, signals }); // steps 2 and 8
if (!result.allowed) return result;

const user = await checkPassword({ username, password }); // steps 4 and 15
if (!user) {
  await guard.reportFailure({ intent, signals }); // step 5
  return { allowed: false };
}
return { ...result, user };
```

The rule that leads to step 8 is a limit on failures for the account:

```ts
{ per: 'subject', count: 'failures', max: 5, window: '15m', onHit: 'protect', protectFor: '1h' }
```

The account is protected, not locked. Its owner enters a code and carries on.

### Slow down one source

The same reports can make a source wait, and longer each time. Count its failures too, and give it a ladder:

```ts
const login = {
  level: 'open',
  limits: [{ per: 'ip', count: 'failures', max: 10, window: '15m', onHit: 'escalate' }],
  escalation: { ip: { steps: ['wait 30s', 'wait 5m', 'block 1h'] } },
} satisfies Strategy;
```

Every tenth failure in the window is a strike. The first gives a wait of 30 seconds, the second 5 minutes, and the third a block. `request` then answers with `retryAfter`, even for the right password. Other sources, and the account, are unaffected.

Failures that arrive during a wait add no strike. For a shorter leash, count per `device` with a lower `max`.

### Check the password before sending a code

At step 9 your `send` function checks the password, and returns `false` if it is wrong. No code is sent, and the reply at step 10 is the same.

The whole thing is in [examples/login.ts](../../examples/login.ts).

## Lookup

![An order number and postcode open an order. After many different orders from one device, the guard asks for a code, which is sent only if the details match.](../../assets/diagrams/png/overview-lookup.png)

A guest types an order number and a postcode. The order number is the subject. The postcode goes in `metadata`, so your `send` function can check it at step 8.

The rule that leads to step 7 counts different orders, not visits:

```ts
{ per: 'device', count: 'distinct', max: 5, window: '1h', onHit: 'escalate' }
```

Opening one order many times counts once. The first step of the escalation for `device` is `challenge`.

The whole thing is in [examples/order.ts](../../examples/order.ts).

## Next

- [Strategies and limits](../strategies-and-limits.md): what you can count.
- [Build the client](build-the-client.md#login-and-lookup): what the page says in each case.
