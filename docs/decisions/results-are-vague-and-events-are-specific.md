# Results are vague and events are specific

Status: Accepted

## Context

Callers need to know what to do next. Operators need to know why.

## Decision

A result says whether it is allowed, and what to do next, if anything. [Allowed or not](allowed-or-not.md) has its shape. The cause goes to events, logs and metrics. Those carry names from fixed lists, never identifiers.

## Consequences

- Support staff need the logs to explain a refusal.
- An open strategy gives a `challenge` for wrong details too, and issues a decoy.
