# Escalate the source, protect the subject

Status: Accepted

## Context

A source and a subject need different treatment. A block on an account also applies to its owner.

## Decision

A source climbs a ladder of wait, challenge, block and ban. A subject is never blocked by its failures. It is protected: everyone must pass a challenge.

## Consequences

- Protection covers the subject in every action, and applies where the strategy has a challenge. An action without one is unaffected.
- A protected subject stays available to its owner, who passes a challenge. [Shared limits are divided](shares.md) keeps challenges available for them.
- `protect` needs someone to ask, so a subject with nobody cannot be opened until protection ends.
