# rate-limiter-flexible is optional, not the base

Status: Accepted

## Context

It is mature and supports many stores, and it stores one number for each key.

## Decision

A limit may hand its counting to it through the limiter port. The guard keeps its own counting, because distinct counts, the ladder and grants each change several values in one atomic step.

## Consequences

- The package has no dependencies.
- We maintain a rolling window of our own.
