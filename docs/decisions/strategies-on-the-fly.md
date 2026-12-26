# Strategies can be worked out on the fly

Status: Accepted

## Context

The right rules can depend on what is being asked: a large amount, a new account, a sales channel. One fixed strategy for each action pushes that choice into the calling code.

## Decision

Any field of a strategy, at any depth, can be a value, a promise, or a function of the intent and the signals. So can the whole strategy. `mode` is worked out first, so closing an action never waits for another lookup. The intent itself stays plain: it holds the facts the functions decide from.

## Consequences

- A strategy with functions cannot be checked at startup. It is checked on every call instead, and a bad one refuses.
- The functions run on every call, so their speed is the guard's speed.
- A port that answers differently for each intent must say so with `varies`, or a failure could apply one person's rules to another.
