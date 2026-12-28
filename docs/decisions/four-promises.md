# Four promises, and the rest refuses

Status: Accepted

## Context

Servers stop, storage fails and answers arrive twice. The guard could remember more, so that every such answer still succeeds. Each thing it remembers costs storage calls on every challenge, and is one more thing that can fail.

## Decision

The guard makes four promises. They hold on any number of servers, for as long as storage keeps its data:

1. One challenge gives at most one grant, and a grant is redeemed at most once.
2. A challenge never has more answers checked than its `maxTries`.
3. The guard's own limits count a challenge once, however often it is answered.
4. Once a challenge is exchanged for a grant, `respond` allows. Nothing that fails afterwards changes that.

Each rests on a single step in storage. In every other case the guard refuses, and the user answers again or asks for another challenge.

A change that keeps one of these promises belongs in the code. One that makes a rare refusal rarer has to be worth its storage calls.

## Consequences

These are accepted:

- **An answer that waits uses a try.** When a shared limit is full, `respond` says when to try again. With no tries left, the user needs another challenge.
- **A provider that can check a code only once** says no to the same code after a wait. The user needs another challenge. If two copies of an answer arrive together, one can count as a mistake, and on the last try it can end the challenge.
- **An outside limiter counts each right answer**, so one that is sent again counts again.
- **A provider can be asked twice** about one answer.
- **If the reply is lost, so is the grant.** The user is challenged again.
- **A refused call may have done part of its work**, such as counting towards a limit.

If `respond` often reports `window_full`, the shared limit is too low for the traffic. Raise it before anything else.
