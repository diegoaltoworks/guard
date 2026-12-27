<p align="center"><img alt="Guard. Gate what matters." src="assets/brand/banner.png"></p>

# Guard

Guard decides whether an action may go ahead. Your server asks before it acts, and the answer is to go ahead, to wait, or to confirm it with the account's owner first.

[![npm](https://img.shields.io/npm/v/@diegoaltoworks/guard)](https://www.npmjs.com/package/@diegoaltoworks/guard)
[![Licence](https://img.shields.io/npm/l/@diegoaltoworks/guard)](LICENSE)

- **Limits** how often an action can run: per device, per address, per account or in total.
- **Challenges** the caller, for example with a code sent to the email on file.
- **Allows one action for each challenge passed**, with exactly the details that were approved.
- **Escalates** step by step when a source keeps going over its limits. The account stays available to its owner.

It is a TypeScript library with no dependencies. You bring the storage and the way to reach your users.

## How it works

![When request or respond allows it, your action can run. If another service performs it, respond gives a grant, and that service redeems it first. Storage holds the counts, the challenge and the grant.](assets/diagrams/png/overview-flow.png)

1. **Request.** May I do this? If a challenge is needed, the user is sent a code.
2. **Respond.** Is this code right? If so, go ahead, once.
3. **Redeem.** Only if another service performs the action. It uses the grant that `respond` gave, so it can check for itself.

[How it works](docs/how-it-works.md) explains each one.

## Install

```sh
npm install @diegoaltoworks/guard
```

It needs Node 20 or later, and is published as ES modules. If more than one server runs your app, it also needs a shared store, such as Redis or Postgres. In a cluster, you can [run guard as a service](docs/guides/run-guard-as-a-service.md), so that only one service has access to that store.

## Example

This protects changing the email address on an account. First, describe the action and its rules:

```ts
import { createGuard } from '@diegoaltoworks/guard';
import { localIssuer } from '@diegoaltoworks/guard/local-issuer';
import { fromIoredis, redisStorage } from '@diegoaltoworks/guard/redis';

const guard = createGuard({
  storage: redisStorage({
    run: fromIoredis({ client: redis }),
  }),
  secret: process.env.GUARD_SECRET!,
  strategies: {
    changeEmail: {
      level: 'sensitive',
      limits: [{ per: 'device', max: 5, window: '1h' }],
      challenge: {
        by: localIssuer({
          secret: process.env.CODE_SECRET!,
          send: emailTheOwner, // you write this
        }),
      },
    },
  },
});
```

Every call to guard says who is asking, and what for:

```ts
const signals = { device, ip };
const intent = {
  resource: 'account',
  subject: accountId,
  action: 'changeEmail',
  metadata: { newEmail },
} as const;
```

**The user asks for the change.** Guard sends the owner a code:

```ts
const asked = await guard.request({ intent, signals });
// { allowed: false, challenge: { id: '3d55...' } }
```

Send that to the client, which asks the user for the code.

**The user types the code.** The client sends the same details again, with `challenge: { id, answer }`:

```ts
const answered = await guard.respond({ intent, signals, challenge });
if (!answered.allowed) return answered;

await saveEmail(newEmail);
```

A right answer works once, and only for this change.

**If another service makes the change**, pass it `answered.grant`. It redeems the grant before it acts:

```ts
const redeemed = await guard.redeem({ intent, signals, grant });
if (!redeemed.allowed) return redeemed;

await saveEmail(newEmail);
```

Each call returns a result, and `allowed` is always there. When it is `false`, the rest of the result says what to do next:

| The result has | What the client does                |
| -------------- | ----------------------------------- |
| `challenge`    | Asks for the code, then calls again |
| `retryAfter`   | Waits that many seconds             |
| Only `allowed` | Stops                               |

[Getting started](docs/getting-started.md) builds this step by step, with nothing to set up.

## Documentation

|                                                                                     |                                                                              |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| [Getting started](docs/getting-started.md)                                          | Your first protected action                                                  |
| [How it works](docs/how-it-works.md)                                                | The ideas, in one page                                                       |
| [Guides](docs/guides/README.md)                                                     | How to do one thing: build the client, choose a challenge, change rules live |
| [API](docs/reference/api.md)                                                        | Every method, and what it returns                                            |
| [Configuration](docs/reference/configuration.md)                                    | Every setting and its default                                                |
| [Storage](docs/reference/storage.md) and [challenges](docs/reference/challenges.md) | What is included, and how to set it up                                       |
| [All reference pages](docs/reference/README.md)                                     | Metrics, types, adapters and the glossary                                    |
| [Security](SECURITY.md)                                                             | What it doesn't do, and what you must get right                              |

## Is it right for you?

**Use it** for actions that need a limit, a confirmation from the owner, or both: account changes, payments, logins and lookups.

**Use something else** if you only need "N attempts per key": [rate-limiter-flexible](docs/guides/use-rate-limiter-flexible.md) is simpler and widely used. For limits on overall traffic, use your CDN.

**How well it protects you depends on how you set it up**: your rules, your storage, how you reach your users, and whether it runs in one app or across many. [Security](SECURITY.md) lists what it covers and what is yours to get right. Guard is provided as is, under the MIT licence.

## Licence

[MIT](LICENSE)
