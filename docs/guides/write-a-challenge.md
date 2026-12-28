# Write a challenge

A challenge can be anything that proves the caller is the owner: a code sent by any kind of message, an authenticator app, or a service you already run. The guard calls it through one interface, the challenge port.

## The interface

A challenge port has two functions. `issue` challenges the user, and `verify` checks their answer.

```ts
const myChallenge: ChallengePort = {
  issue: async ({ challenge, signals, expiresInMs }) => true, // was there anyone to ask, and was it sent?
  verify: async ({ challenge, signals, answer }) => false, // is this the right answer?
};
```

Both receive the same `challenge`:

| Field                                       | What it is                         |
| ------------------------------------------- | ---------------------------------- |
| `id`                                        | Random, and new for each challenge |
| `resource`, `subject`, `action`, `metadata` | The intent that is being approved  |

`signals` say where the call came from. `issue` also gets the time to live, and `verify` also gets the `answer`.

A port can also have `forget({ challenge })`. The guard calls it once the challenge has been passed, so you can remove what you kept for it. It is not called when a challenge runs out of time or tries, so give what you keep an end of its own.

Pass the port as `challenge: { by: myChallenge }` in a strategy.

## Local or remote

**Local** means in the app that runs the guard. **Remote** means in another service, called over the network. Two things can be either: making and checking the code, and delivering it.

![Local issuer, local delivery: the app with the guard makes, sends and checks the code. Local issuer, remote delivery: the app makes and checks it, and another service sends it. Remote issuer: another service does all three.](../../assets/diagrams/png/overview-issuers.png)

|                                                                     | Makes and checks the code | Delivers it | Adapter        |
| ------------------------------------------------------------------- | ------------------------- | ----------- | -------------- |
| 1. [Local issuer, local delivery](#local-issuer-local-delivery)     | Local                     | Local       | `localIssuer`  |
| 2. [Local issuer, remote delivery](local-issuer-remote-delivery.md) | Local                     | Remote      | `localIssuer`  |
| 3. [Remote issuer](remote-issuer.md)                                | Remote                    | Remote      | `remoteIssuer` |

The first is the simplest. Whoever makes the code also checks it, so a remote issuer is always delivered remotely too.

Both adapters are ready-made challenge ports. For anything else, write your own.

## Who does what

| You                       | The guard                                          |
| ------------------------- | -------------------------------------------------- |
| Find who to ask           | Decide when to ask                                 |
| Send the message          | Limit how many are sent                            |
| Say if an answer is right | Limit the tries, and the time to answer            |
|                           | Tie the answer to one intent, and let it work once |

## Which one to start from

Each of these is a working function in [examples/own-challenge.ts](../../examples/own-challenge.ts), run against the real guard on every change.

| You have                                                | Start from                                              |
| ------------------------------------------------------- | ------------------------------------------------------- |
| A way to send a message, such as email, SMS or WhatsApp | [`messageIssuer`](#local-issuer-local-delivery)         |
| A provider that makes and checks codes                  | [`remoteProvider`](#remote-issuer-from-a-provider)      |
| A remote service with an API you can't change           | [`remoteApi`](#remote-issuer-from-a-fixed-api)          |
| Users with an authenticator app                         | [`authenticator`](#use-an-authenticator-app)            |
| A push to approve, or a colleague who can               | [`approval`](#wait-for-a-yes)                           |
| Different users with different kinds                    | [`pickedBy`](#let-each-user-have-their-own)             |
| None of these                                           | [Work without a challenge](work-without-a-challenge.md) |

## Local issuer, local delivery

Use `localIssuer`, and supply only `send`. It makes the code from the challenge id, so there is nothing to store.

![The guard asks localIssuer to issue a code for a challenge id. It makes the code, finds the address and sends it. Later the guard passes on the answer, and localIssuer works the code out again to check it.](../../assets/diagrams/png/overview-local_issuer.png)

```ts
const messageIssuer = localIssuer({
  secret,
  send: async ({ code, challenge }) => {
    // step 3 has made the code
    const owner = await findOwner(challenge); // step 4: your records
    if (!owner?.address) return false;
    await sendMessage({
      to: owner.address,
      text: `Use ${code} to change your email to ${challenge.metadata.newEmail}.`,
    }); // step 5
    return true; // step 6
  },
});
```

Say what the code approves, so nobody reads it out for something they didn't ask for. To keep a hash of each code in your own database, use [`storedCode`](../reference/challenges.md#storedcode).

## Let the user choose how

The guard doesn't know how a code is sent. To let the user choose, put the choice in `metadata`:

```ts
metadata: { newEmail, sendBy: 'sms' }
```

It reaches whatever sends the code: a local `send`, or a remote service. That code looks up the address for this method:

```ts
const by = challenge.metadata.sendBy ?? 'email';
const to = await addressOf({ resource: challenge.resource, subject: challenge.subject, by });
if (!to) return false;
```

- **The user chooses the method, never the address.** The address always comes from your records.
- **Accept only the methods you offer.** Return `false` for any other, and for one this user hasn't set up.
- **Send the same value with every call, including `redeem`.** Metadata is part of the intent.
- **A different method is a different intent.** If the user switches from email to SMS, call `request` with the new value and the old `challenge`. The old code ends, and a new one is sent.

To show the user their options, ask your own service. Both examples, [own-challenge.ts](../../examples/own-challenge.ts) and [remote-services.ts](../../examples/remote-services.ts), use `sendBy`.

## Remote issuer from a provider

The provider makes the code, sends it and checks it. Use the challenge `id` as its reference.

![Your port finds the address and asks the provider to send a code. To check an answer, it asks the provider again, with the same reference.](../../assets/diagrams/png/overview-remote_provider.png)

```ts
const remoteProvider: ChallengePort = {
  issue: async ({ challenge }) => {
    // step 2
    const owner = await findOwner(challenge); // step 3
    if (!owner?.phone) return false;
    await provider.start({ phone: owner.phone, reference: challenge.id }); // step 4
    return true; // step 7
  },
  verify: ({ challenge, answer }) => provider.check({ reference: challenge.id, code: answer }), // steps 10 and 11
};
```

If a provider can only check by phone number, a code sent for one action could approve another. Use `localIssuer`, and let the provider only deliver it.

## Remote issuer from a fixed API

If you can shape the service's API, use [`remoteIssuer`](remote-issuer.md). If the API is fixed, translate it as `remoteApi` does in the example:

- Say yes only to the exact reply that means yes. Throw on anything you don't expect.
- Set a timeout. The guard waits for as long as you do.
- Refuse redirects, so a token is never sent somewhere else.

## Use an authenticator app

![Nothing is sent. The port says whether the user has an app set up, and later checks the code from it and marks it used.](../../assets/diagrams/png/overview-authenticator.png)

Nothing is sent. `issue` answers whether this user has one set up, and `verify` checks the code with your TOTP library.

A code from an app stays right for a while, and it isn't tied to a challenge. Record the time step you accepted, in one atomic write, and refuse it the next time. The example does this with `useStep`, at step 9.

## Wait for a yes

![An approval service asks somebody. When they have said yes, your server calls respond, and the service confirms it.](../../assets/diagrams/png/overview-approval.png)

For a push notification, or a colleague who approves, `issue` asks and `verify` looks up whether they said yes. The caller sends any text as the answer.

Call `respond` (step 8) once they have said yes (step 6), and not in a loop: each early call uses up one of the tries. Watch for the yes through your own service.

## Let each user have their own

![One port looks up which kind this user has, and passes both issue and verify to it.](../../assets/diagrams/png/overview-pickedby.png)

Give the guard one port that picks another, as `pickedBy` does. It must pick the same one for `issue` (step 3) and `verify` (step 10). If the user changes their choice in between, they have to start again.

An account is only as safe as the weakest kind it may use. If a user has an authenticator app, don't quietly fall back to a sent code.

For a different kind per action, there is nothing to build. Name each in `challenges`, and use the name in `by`. See [Settings](../reference/configuration.md).

## Rules to keep

**In `issue`:**

- **Look the address up in your own records.** Never send to one from the request. When the address is what changes, send to the old one.
- **Return `true` only when it was sent.** Until then, no answer is right.
- **Return `false` when there is nobody to ask**, or when a detail in `metadata` is wrong.
- **Throw when sending fails.** The caller can then try again, and it isn't counted.

**In `verify`:**

- **Return `true` only for the right answer to this challenge.** Check it by `id`.
- **You need not use the answer up.** The guard lets one through, once. If a provider can check a code only once, that works too: the guard doesn't ask again about an answer that was right.
- **Give the same answer if asked twice, where you can.** If a server stops or storage fails just after the check, the guard has no record of it and asks again. A provider that has used the code up then says no, and the user asks for another challenge.
- **Set a short timeout.** Answers to one challenge are checked one at a time, so a slow check holds up the next answer to that challenge. It holds up no other challenge.
- **Throw when you can't tell.** Nothing is allowed, but it does use a try.
- **Compare secrets in constant time**, with `timingSafeEqual`.

**In both:** set your own timeouts, and never log the code or the answer.

## What doesn't fit

- **Anything that must hand data to the browser first**, such as a passkey. The result carries only an `id`.
- **Anything that doesn't prove who the caller is.** See [Rules for any challenge](../reference/challenges.md#rules-for-any-challenge).

## Prove it

Try each of these through a real guard with `memoryStorage`, as [examples/own-challenge.test.ts](../../examples/own-challenge.test.ts) does:

- The right answer is allowed once, and a wrong one never.
- An answer to one challenge does not work for another.
- With nobody to ask, and with the sender down, nothing is allowed.
- With the checker down, or replying with something odd, nothing is allowed.
