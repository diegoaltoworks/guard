# One vocabulary

Status: Accepted

## Context

The code, the docs and the logs describe the same things, and should use the same words for them.

## Decision

The caller acts and the guard gives a result. The caller can `request`, `respond`, `redeem`, `reportFailure`. The result is allowed or not, as [Allowed or not](allowed-or-not.md) describes. A challenge port `issue`s and `verify`s; nothing else uses those words. The glossary names each thing once and lists the words to avoid. `npm run check:docs` enforces it.

## Consequences

- Renaming a method is a breaking change.
