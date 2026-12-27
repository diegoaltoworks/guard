# Run guard as a service

Use this when several apps need the guard, and they shouldn't all have access to its storage. One service runs the guard, and the apps call it over HTTP.

![Apps call the guard service with their own tokens. Only the guard service reaches the storage and the delivery service.](../../assets/diagrams/png/overview-cluster.png)

|                                      | Guard in each app                 | Guard as a service              |
| ------------------------------------ | --------------------------------- | ------------------------------- |
| Who needs storage access and secrets | Every app                         | Only the guard service          |
| Where the rules live                 | In every app, and they must match | In one place                    |
| What an app may do                   | Anything                          | The calls you list for it       |
| Network calls for each check         | To storage                        | To the service, then to storage |
| What you run                         | Nothing extra                     | One more service                |

`request`, `respond`, `redeem` and their results are the same either way, so an app can move from one to the other. If only one app uses the guard, keep it in that app.

## The flow

It is the same as [in two places](../how-it-works.md#in-two-places), step for step. The difference is that the calls to the guard now cross the network.

The downstream server talks to the user. The upstream server performs the action.

**The guard service only answers.** It has none of your application's code, and it needs no access to the services that perform your actions. At step 8, the downstream server calls the upstream server itself.

![The downstream server calls request, then respond, on the guard service, and gets a grant. It sends the change and the grant to the upstream server, which calls redeem on the guard service and then acts.](../../assets/diagrams/png/overview-service.png)

## The guard service

Create the guard as usual, and put it behind `guardService`:

```ts
import { createServer } from 'node:http';
import { appsByToken, guardService } from '@diegoaltoworks/guard/guard-service';

const service = guardService({
  guard,
  appOf: appsByToken({
    apps: [
      {
        name: 'downstream',
        tokens: [process.env.DOWNSTREAM_TOKEN!],
        can: { changeEmail: ['request', 'respond'] },
      },
      { name: 'upstream', tokens: [process.env.UPSTREAM_TOKEN!], can: { changeEmail: ['redeem'] } },
    ],
  }),
  onProblem: ({ status, app, call, error }) => logger.warn({ status, app, call, error }),
});

createServer(service).listen(8080);
```

- **Give each app its own token, and only the calls it makes.** Here the downstream server can ask, and only the upstream server can redeem.
- **Set `grants: 'always'` on open actions.** The upstream server can then tell that the guard allowed the request, whoever calls it. See [An open action in another service](../how-it-works.md#an-open-action-in-another-service).
- **Run as many copies as you need.** They share the storage and the secrets, and a grant still works once. See [Run several copies](run-several-copies.md).
- **Serve it over HTTPS,** or inside a network that encrypts traffic between services.
- **Let only this service reach the storage.** In Kubernetes, use a `NetworkPolicy`.

## The apps

An app uses `remoteGuard` in place of `createGuard`. It needs no storage, rules or secrets of the guard's:

```ts
import { remoteGuard } from '@diegoaltoworks/guard/remote-guard';

const guard = remoteGuard({
  url: 'https://guard.internal',
  headers: () => ({ authorization: `Bearer ${process.env.GUARD_TOKEN}` }),
});
```

The rest of the code doesn't change:

```ts
// The downstream server
const answered = await guard.respond({ intent, signals, challenge }); // step 6
if (!answered.allowed) return answered;
return upstream.changeEmail({ accountId, newEmail, signals, grant: answered.grant }); // step 8
```

```ts
// The upstream server
const redeemed = await guard.redeem({ intent, signals, grant }); // step 9
if (!redeemed.allowed) return redeemed;
await saveEmail(newEmail); // step 11
```

`run` isn't part of `remoteGuard`. It is a shortcut for one app that both asks and acts, with the guard inside it.

## Signals

The service can't see the user's device or address. It relies on what each app sends in `signals`, so [collect them](choose-what-to-pass.md) in the app that receives the user's request, and pass them on with every call.

## When the service can't be reached

The answer is no, as it is when storage is down. `onError` tells you why.

For an open action that should carry on, list it in the app:

```ts
remoteGuard({ url, headers, allowWhenDown: ['lookup'] });
```

This applies to `request` only. Never list a sensitive action, or one with `grants: 'always'`: without the service there is no grant, so `redeem` would refuse.

`remoteGuard` doesn't repeat a call. The service may have received the first one, and a grant works once. If the reply to `redeem` is lost, the result is no, and the user is challenged again.

## Codes

The issuer runs where the guard runs, so a [local issuer](write-a-challenge.md#local-or-remote) keeps its secret in the guard service. To keep users' addresses out of the guard service, use [remote delivery](local-issuer-remote-delivery.md) or a [remote issuer](remote-issuer.md).

## Try it

[examples/guard-service.ts](../../examples/guard-service.ts) has the service, a downstream server and an upstream server, and its test runs them over HTTP. Every option is in [Guard service](../reference/guard-service.md).
