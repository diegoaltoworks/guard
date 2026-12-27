# Remote issuer

Use this when a remote service does the whole job. The app that runs the guard never has the code secret, and only sees what the user types.

|                                           |                                                                          |
| ----------------------------------------- | ------------------------------------------------------------------------ |
| **Local**, in the app that runs the guard | Asks the issuer service, and counts the tries                            |
| **Remote**, in the issuer service         | Makes the code, finds the address, sends the code, and checks the answer |

If the remote service only needs to send the message, [Local issuer, remote delivery](local-issuer-remote-delivery.md) is simpler.

![The guard asks an issuer service to issue a code for a challenge id. The service makes the code, finds the address and sends it. Later the guard passes on the answer, and the service says if it is right.](../../assets/diagrams/png/overview-remote_issuer.png)

## Local: the app that runs the guard

`remoteIssuer` makes both calls to the service (steps 2 and 10):

```ts
const remote = remoteIssuer({
  url: 'https://issuer.internal',
  headers: () => ({ authorization: `Bearer ${token}` }),
});
```

There is nothing else to write. If the service's API is already fixed, [translate it](write-a-challenge.md#remote-issuer-from-a-fixed-api) instead.

## Remote: the issuer service

Two endpoints. `/issue` covers steps 3 to 6, and `/verify` covers steps 11 and 12.

| Endpoint  | It receives                                                                 | It replies                                                       |
| --------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `/issue`  | `id`, `resource`, `subject`, `action`, `metadata`, `signals`, `expiresInMs` | `{ "sent": true }`, or `false` if this user can't be sent a code |
| `/verify` | The same without `expiresInMs`, and with `answer`                           | `{ "verified": true }` or `false`                                |

`metadata` carries the user's choice of method, if you [let the user choose how](write-a-challenge.md#let-the-user-choose-how).

Reply with an error when something fails. An error never allows anything. `false` means a definite no.

- **Accept calls only from the guard's app.** A direct call to `/issue` skips the limits on sending, and one to `/verify` skips the limit on tries.
- **Check the answer against its `id`,** so a code for one challenge never works for another.
- **Reply `sent: true` only once the message provider has accepted the message.**

## How the service checks a code

It has two choices:

|                     | Work it out again                                       | Store it                                                |
| ------------------- | ------------------------------------------------------- | ------------------------------------------------------- |
| How                 | `HMAC(secret, id)`, both to send and to check           | A random code, saved as a keyed hash under `id`         |
| The service keeps   | Only its secret                                         | A row for each code, until `expiresInMs` has passed     |
| Adapter to build on | [`localIssuer`](../reference/challenges.md#localissuer) | [`storedCode`](../reference/challenges.md#storedcode)   |
| Choose it when      | You have no reason to store codes                       | You need your own code format, or a record of each code |

You can use either adapter inside the service. `issuerService` in [examples/remote-services.ts](../../examples/remote-services.ts) uses `localIssuer`, so it stores nothing.

Neither choice has to count tries. The guard does that in its own storage, before it calls `/verify` (step 9):

| The guard                              | The service                          |
| -------------------------------------- | ------------------------------------ |
| Makes the challenge id                 | Makes the code for that id           |
| Ties it to one intent                  | Finds the address and sends the code |
| Counts the codes sent and the tries    | Says if an answer is right           |
| Ends the challenge when its time is up |                                      |
| Gives one grant for a right answer     |                                      |

## Use local and remote together

One guard can use a local issuer for some actions and a remote issuer for others. Give each a name, and choose per action. Each action then follows its own drawing:

| Action        | Challenge | Drawing                                                          |
| ------------- | --------- | ---------------------------------------------------------------- |
| `changeEmail` | `local`   | [Local issuer, remote delivery](local-issuer-remote-delivery.md) |
| `makePayment` | `remote`  | Remote issuer, at the top of this page                           |

```ts
const guard = createGuard({
  storage,
  secret,
  challenges: { local, remote },
  strategies: {
    changeEmail: { level: 'sensitive', limits, challenge: { by: 'local' } },
    makePayment: { level: 'sensitive', limits, challenge: { by: 'remote' } },
  },
});
```

To choose per user instead, see [Let each user have their own](write-a-challenge.md#let-each-user-have-their-own).

For an open action, prefer a local issuer. The time a remote check takes can show that the details were right.

## Try it

[examples/remote-services.test.ts](../../examples/remote-services.test.ts) runs both services over HTTP, with one guard that uses the two of them. It covers a wrong code, a user who can't be reached, a failed message, a chosen method and a caller without the token.
