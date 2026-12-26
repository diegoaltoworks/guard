# Changelog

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
