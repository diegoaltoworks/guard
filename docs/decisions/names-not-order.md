# Names, not order

Status: Accepted

## Context

Many calls take several pieces of text. Passed in order, two can be swapped and still compile. Named fields make each one explicit.

## Decision

Every public function and port takes one object with named fields. The intent is passed whole, as `{ intent }`, with `signals` and `challenge` beside it. The intent is only what gets hashed, so who is asking stays out. An intent with a field that does not belong is refused.

## Consequences

- The caller's side of a challenge is `answer`. `response` would clash with an HTTP response in the same function.
- A field can be added without breaking a caller, and nothing depends on order.
- The linter refuses a second argument in anything public. Shapes that belong to other libraries are marked.
- Helpers inside the core may still take arguments in order.
