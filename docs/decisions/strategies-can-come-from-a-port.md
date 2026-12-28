# Strategies can come from a port

Status: Accepted

## Context

Each action needs its own rules, and teams change them as traffic changes. Rules fixed at startup need a deployment.

## Decision

`strategies` is a record, or a port that is asked on every call. A strategy can be plain JSON. Every live answer is copied, frozen and checked in full, on every call. A failure keeps the last good answer, then the defaults, then refuses. Each strategy has a mode: `enforce`, `observe`, `off` or `closed`. `redeem` allows the action when the strategy needs no grant, so the calls never change.

## Consequences

- Whoever controls the flags controls the protection.
- `redeem` alone does not prove that a challenge was passed. The strategy's level says whether one was needed, and `grants: 'always'` asks for proof that the request was allowed.
- A mode is data, not a method. A method would need a deployment to change.
