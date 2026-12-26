# The guard makes the id, and the provider finds the person

Status: Accepted

## Context

A challenge has to be tied to whoever asked for it, and sent to the owner of the subject. Neither should depend on what a caller supplies.

## Decision

The guard makes a random id for each challenge and returns it in the result. The caller sends it back. The intent is hashed into the challenge, so a code works for one intent and one id. The challenge port gets the resource, the subject and the metadata, and finds the person itself. It answers `false` when there is nobody to ask.

## Consequences

- There is nothing to supply, so nothing to get wrong. An action that needs no code needs no id.
- The guard cannot tell that two requests without an id are the same person, so each gets its own code. A limit per subject keeps that to five an hour.
- Someone can have two different actions approved at once on one subject, each with its own code. A caller that sends the first id with the second action ends the first challenge.
- A detail to check before sending, such as a postcode or a password, goes in `metadata`. It is hashed with your secret and never logged, but your provider sees it, so do not send a password to a remote one.
- Wrong details do not use up the owner's allowance. Each holds a place only while the lookup runs.
