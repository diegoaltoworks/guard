# Examples

Each file goes with a guide, and each guide has a drawing with numbered steps. [Choose a flow](../docs/guides/choose-a-flow.md) lists them all.

| File                                              | What it shows                                                           | Guide                                                                                                                                |
| ------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| [quickstart.ts](quickstart.ts)                    | All three calls, with nothing to set up                                 | [How it works](../docs/how-it-works.md)                                                                                              |
| [server.ts](server.ts) and [client.ts](client.ts) | Both halves over HTTP                                                   | [Build the client](../docs/guides/build-the-client.md)                                                                               |
| [own-challenge.ts](own-challenge.ts)              | Ways to challenge a user                                                | [Write a challenge](../docs/guides/write-a-challenge.md)                                                                             |
| [remote-services.ts](remote-services.ts)          | A remote delivery service, and a remote issuer                          | [Local issuer, remote delivery](../docs/guides/local-issuer-remote-delivery.md) and [Remote issuer](../docs/guides/remote-issuer.md) |
| [guard-service.ts](guard-service.ts)              | One guard service, called by a downstream server and an upstream server | [Run guard as a service](../docs/guides/run-guard-as-a-service.md)                                                                   |
| [change-email.ts](change-email.ts)                | An email change, a queue and live rules                                 | [Protect an email change](../docs/guides/protect-an-email-change.md)                                                                 |
| [login.ts](login.ts)                              | A login that reports failures                                           | [Login](../docs/guides/protect-a-login-or-lookup.md#login)                                                                           |
| [order.ts](order.ts)                              | A lookup by order number and postcode                                   | [Lookup](../docs/guides/protect-a-login-or-lookup.md#lookup)                                                                         |
| [registry.ts](registry.ts)                        | Declaring your own actions, for strict types                            | [Types](../docs/reference/types.md)                                                                                                  |

`npm run example` runs the quickstart. `npm run check:examples` runs the tests.
