# Storage owns the locking

Status: Accepted

## Context

Limits, strikes and grants must hold when calls arrive together, on several servers.

## Decision

Every storage method is one atomic step, and the core relies on nothing else. When answers to one challenge must take turns, taking the turn is such a step too. Redis uses Lua scripts. SQL adapters use a transaction for each change, and document stores refuse to overwrite a newer version. `storageContract` tests the promise with parallel calls.

## Consequences

- A new backend is one adapter, and it can be proved.
- The rules are written twice: in Lua for Redis, and in TypeScript for everything else. The contract keeps them the same.
- The storage port has fewer, larger methods than a simple key-value store.
- The memory adapter is correct for one process only.
