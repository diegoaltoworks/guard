# Changelog

## Unreleased

- **Redis:** a storage call that escalates with no steps now does nothing, as with every other store. Before, it wrote a ban with no end. A guard refuses such a strategy, so this only concerns code that calls the storage port itself
- **`storageContract`:** checks the same, so run it again if you wrote an adapter
- **Docs:** every code sample is compiled

## 0.1.1

Safe to run beside 0.1.0: what is kept in storage has not changed.

- **Postgres:** a check that changes nothing no longer locks its row. Callers who share a signal, such as `client`, no longer wait for each other because of it
- **Intent:** `subject` must be text. Before, an object was accepted, and every object counted as the same subject. A number now throws too
- **`ban` and `block`:** an invalid duration rejects the promise. The guard service answers 400, not 500
- **`remoteGuard` and `remoteIssuer`:** `timeoutMs` now covers `headers` too
- **`remoteGuard`:** an `onError` that fails no longer changes the answer. `HttpError` is exported, so you can check for it
- **Secrets and tokens:** one that isn't set now gives a clear message
- **Types:** `LiveGuardOptions` is exported
- **Docs:** a guide to [running several copies](docs/guides/run-several-copies.md), and which TypeScript settings to use

## 0.1.0

First version.

- **Three calls**: `request`, `respond` and `redeem`, and `run` as a shortcut for all of them
- **Limits** on attempts, on different subjects or on failures, in rolling windows
- **Escalation** for a source over its limits: wait, challenge, block, ban
- **Protection** for an account with too many failures, which stays available to its owner
- **One-time grants**, for when another service performs the action, tied to one subject, one action and its exact details
- **Storage** in Redis, Postgres, MySQL, MongoDB, DynamoDB, SQLite or memory, and a contract test for writing more
- **Challenges** from a local or remote issuer, or a code you store, and examples for remote delivery, SMS providers, authenticator apps and approvals
- **Guard as a service**: `guardService` puts a guard behind HTTP for many apps, each with its own token and calls, and `remoteGuard` calls it
- **Live rules**: `enforce`, `observe`, `off` and `closed`, from code or from OpenFeature
- **Metrics, logs and events**, with OpenTelemetry, Prometheus, pino and winston adapters
- **Strict types** for your own actions, signals and challenges
- An optional limiter through rate-limiter-flexible
- An example client and server for the browser
