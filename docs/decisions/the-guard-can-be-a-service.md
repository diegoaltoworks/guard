# The guard can be a service

Status: Accepted

## Context

In a cluster, several apps need the guard. Giving each one access to the storage and the secrets lets any of them read or change what the guard relies on.

## Decision

The core stays a library. `guardService` puts a guard behind HTTP, and `remoteGuard` is a `Guard` that calls it. The service knows each app, and allows only the calls listed for it.

`request`, `respond`, `redeem` and `reportFailure` take and return plain JSON, so they travel as they are. `run` is left out, because it is for one app that both asks and acts. The service only answers: it runs no application code, and calls none of the services that act.

## Consequences

- Only the service needs the storage, the rules and the secrets.
- An app doesn't depend on which kind of guard it has.
- An unreachable service refuses. The app lists any exceptions, because the rules are on the other side.
- A call is never repeated, because `request` counts and `redeem` works once.
- The service relies on the signals that apps send.
