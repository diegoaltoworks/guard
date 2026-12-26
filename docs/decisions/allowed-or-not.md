# Allowed or not, and an optional single call

Status: Accepted

## Context

A caller asks one question of a result: may this go ahead? If not, it needs to know what to do next. Many endpoints also make the same calls in the same order.

## Decision

A result has `allowed`, true or false. When false, it carries `challenge` if there is something to answer, or `retryAfter` if there is something to wait for. With neither, the answer is no. The challenge goes back as it came, with the answer added: `{ ...challenge, answer }`.

`run` makes the calls in order, and calls `act` only when all of them allow it. It gives back `{ allowed: true, result }`, because the caller needs what the action returned. A refusal has no `result`. The name is neutral because it may read, change or delete. It is a shortcut and not the main way in: it hides the steps, and the caller still has to keep the challenge and send it back. So the README, the guides and the examples show the separate calls first. Those are also needed for an action that happens in another service.

Events and metric labels say `allowed` or `denied`, because a label has to be text.

## Consequences

- Code that only checks `allowed` is always safe.
- Not allowed does not always mean stop. The caller must look for `challenge` and `retryAfter`.
- A result is an object, so testing the result itself is always true. Test `result.allowed`.
- A field added to `challenge` reaches the caller, so it must never show whether the details were right, how many tries are left or where a code went.
- `run` cannot hide a repeated action. That still needs an idempotency key.
