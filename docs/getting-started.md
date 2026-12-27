# Getting started

This page protects one action, changing an email address, on your own machine. It needs no database and no email service.

## 1. Install

```sh
npm install @diegoaltoworks/guard
```

## 2. Describe the action

Save this as `guard.mjs`:

```js
import { createGuard } from '@diegoaltoworks/guard';
import { memoryChallenge, memoryStorage } from '@diegoaltoworks/guard/memory';

let code;

const guard = createGuard({
  storage: memoryStorage(),
  secret: 'at-least-32-characters-kept-private',
  strategies: {
    changeEmail: {
      level: 'sensitive', // needs proof
      limits: [{ per: 'device', max: 5, window: '1h' }],
      challenge: {
        by: memoryChallenge({
          send: async (message) => {
            code = message.code;
            return true;
          }, // in real life, send an email
        }),
      },
    },
  },
});
```

## 3. Ask before you act

Add this, and run it with `node guard.mjs`:

```js
const intent = {
  resource: 'account',
  subject: 'user-42',
  action: 'changeEmail',
  metadata: { newEmail: 'new@example.com' },
};
const signals = { device: 'laptop' };

// The first call from the client
const { challenge } = await guard.request({ intent, signals });

// The second call, with the code
console.log(await guard.respond({ intent, signals, challenge: { ...challenge, answer: 'wrong' } }));
const answered = await guard.respond({
  intent,
  signals,
  challenge: { ...challenge, answer: code },
});
console.log(answered);

// The same code again
console.log(await guard.respond({ intent, signals, challenge: { ...challenge, answer: code } }));
```

You will see something like this:

```text
{ allowed: false, challenge: { id: '3d55d812-...' } }   the wrong code
{ allowed: true, grant: { id: '3d55d812-...' } }        the right code: go ahead and change it
{ allowed: false }                                      the code was already used
```

## 4. Handle each result

Each call returns a result, and `allowed` is always there. When it is `true`, go on. When it is `false`, the rest of the result says what to do next:

| The result has | Do this                                                 |
| -------------- | ------------------------------------------------------- |
| `challenge`    | Send it to the client, which asks the user for the code |
| `retryAfter`   | Tell the client to wait that many seconds               |
| Only `allowed` | Stop                                                    |

Guard doesn't throw to say no, so check every result.

The `grant` is for when [another service performs the action](how-it-works.md#where-each-call-runs). If yours does it, you don't need it.

## 5. Make it real

**Choose a store.** Memory works for one process only.

| You run               | Use                                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------------------- |
| Several servers       | [Redis](reference/storage.md#redis), or [another shared database](reference/storage.md#other-databases) |
| One process, or tests | `memoryStorage`                                                                                         |

**Choose a challenge.** If you are unsure, use [`localIssuer`](reference/challenges.md#localissuer). You write one function, which finds the owner of the account and sends them the code.

**Pass the real caller.** Give the user a device id in a signed cookie, and take the IP address from a proxy you trust. See [Choose what to pass](guides/choose-what-to-pass.md).

**Try it on real traffic first.** Set `mode: 'observe'`. Everyone gets through, and events say what would have happened. See [Change rules live](guides/change-rules-live.md).

## Next

- [How it works](how-it-works.md) explains what you just ran.
- [Build the client](guides/build-the-client.md) covers the page that asks for the code.
- [examples/server.ts](../examples/server.ts) and [examples/client.ts](../examples/client.ts) are both halves over HTTP.
