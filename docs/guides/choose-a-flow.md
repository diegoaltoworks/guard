# Choose a flow

Every way to use guard that these docs describe, with a drawing of each. Make two choices: where the action runs, and how the user confirms it. Any row from the first table works with any row from the second.

In the drawings, the steps are numbered, and the code samples beside them use the same numbers. A dot marks who sends each one, and a line hops over anyone it only passes. A dashed arrow is a reply. A thick blue arrow crosses the network, and a dotted outline shows what runs in one app.

## Where the action runs

| Your system                                                        | Flow                                                                 | Code                                                |
| ------------------------------------------------------------------ | -------------------------------------------------------------------- | --------------------------------------------------- |
| One server does everything                                         | [In one place](../how-it-works.md#in-one-place)                      | [server.ts](../../examples/server.ts)               |
| A downstream server talks to the user, and an upstream server acts | [In two places](../how-it-works.md#in-two-places)                    | [quickstart.ts](../../examples/quickstart.ts)       |
| Several apps, and only one service may reach the storage           | [Guard as a service](run-guard-as-a-service.md#the-flow)             | [guard-service.ts](../../examples/guard-service.ts) |
| One server, and you want one call                                  | [The shortcut](../how-it-works.md#the-shortcut-run)                  |                                                     |
| A partner's server calls yours                                     | [Server to server](carry-the-challenge.md#server-to-server)          |                                                     |
| Somebody else is at the screen                                     | [Someone else's screen](carry-the-challenge.md#someone-elses-screen) |                                                     |

## How the user confirms it

| You have                                            | Flow                                                                                | Code                                                              |
| --------------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| A way to send messages from this app                | [Local issuer, local delivery](write-a-challenge.md#local-issuer-local-delivery)    | [own-challenge.ts](../../examples/own-challenge.ts)               |
| A provider that makes and checks codes              | [Remote issuer from a provider](write-a-challenge.md#remote-issuer-from-a-provider) | [own-challenge.ts](../../examples/own-challenge.ts)               |
| A remote service that sends messages                | [Local issuer, remote delivery](local-issuer-remote-delivery.md)                    | [remote-services.ts](../../examples/remote-services.ts)           |
| A remote service that makes, sends and checks codes | [Remote issuer](remote-issuer.md)                                                   | [remote-services.ts](../../examples/remote-services.ts)           |
| Different needs for different actions               | [Local and remote together](remote-issuer.md#use-local-and-remote-together)         | [remote-services.test.ts](../../examples/remote-services.test.ts) |
| Users with an authenticator app                     | [Use an authenticator app](write-a-challenge.md#use-an-authenticator-app)           | [own-challenge.ts](../../examples/own-challenge.ts)               |
| Someone who can approve                             | [Wait for a yes](write-a-challenge.md#wait-for-a-yes)                               | [own-challenge.ts](../../examples/own-challenge.ts)               |
| Different users with different kinds                | [Let each user have their own](write-a-challenge.md#let-each-user-have-their-own)   | [own-challenge.ts](../../examples/own-challenge.ts)               |
| No way to reach the user                            | [Work without a challenge](work-without-a-challenge.md)                             |                                                                   |

## Complete actions

| Action                                    | Flow                                                                 | Code                                              |
| ----------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------- |
| Change an email address, at a steady rate | [Protect an email change](protect-an-email-change.md)                | [change-email.ts](../../examples/change-email.ts) |
| Make a payment                            | [Protect a write](protect-a-write.md#check-then-write)               |                                                   |
| Log in                                    | [Login](protect-a-login-or-lookup.md#login)                          | [login.ts](../../examples/login.ts)               |
| Look up an order                          | [Lookup](protect-a-login-or-lookup.md#lookup)                        | [order.ts](../../examples/order.ts)               |
| Any of these, with another rate limiter   | [Use rate-limiter-flexible](use-rate-limiter-flexible.md#using-both) |                                                   |

For every result that each call can give, see [Every path](../reference/every-path.md).
