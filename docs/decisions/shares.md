# Shared limits are divided

Status: Accepted

## Context

Some limits are shared by many callers: the codes sent for one subject, or the total for an action. They need to stay available to all of them.

## Decision

- One device or address gets only a share of the codes for a subject. One that has passed a challenge for that subject has a share of its own, outside the total.
- `request` checks the caller first and shared limits last, and stops at the first refusal.
- A source that must pass a challenge doesn't count towards the limits after its own until it passes. The challenge id says what was left out, in a form only the guard can read.
- Storage records when a challenge was really sent. Until then, no answer to it is right. The caller sees the same reply as for a wrong answer.

## Consequences

- A strategy with shared limits costs a further round trip for each kind.
- A caller who is refused learns about their own limit first, not the most serious one.
- When the total for a subject is used up, an owner on a new device waits for the window to pass.
- An answer to a [discreet](../reference/configuration.md#challenge) challenge that arrives before the sending is confirmed counts as wrong, and uses a try. It works afterwards. To treat it differently would show that it was right. Other challenges reply only after the sending.
- A shared limit can fill up while someone is answering. `respond` then says when to try again, and keeps the challenge. Each answer uses a try, even one that waits: remembering that an answer was right would add storage calls to every challenge.
- Any storage adapter must implement `markIssued`.
