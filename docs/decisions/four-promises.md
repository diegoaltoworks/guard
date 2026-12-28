# Four promises, and the rest refuses

Status: Accepted

## Context

Servers stop, storage fails and answers arrive twice. The guard could remember more, so that every such answer still succeeds. Each thing it remembers costs storage calls on every challenge, and is one more thing that can fail.

## Decision

The guard makes four promises. They hold on any number of servers, in `enforce` mode, for as long as storage keeps its data:

1. One challenge gives at most one grant, and a grant is redeemed at most once.
2. A challenge never has more answers checked than its `maxTries`. With live rules, that is the number in force when each answer arrives.
3. When a right answer counts towards the guard's own limits, a challenge has at most one entry in each window. Answering again renews that entry.
4. Once `respond` knows that a challenge was exchanged for a grant, it allows. Nothing that fails afterwards changes that.

Each rests on a single step in storage. When the guard can't finish an answer, it refuses, and the user answers again or asks for another challenge.

The third is about limits on attempts. A `distinct` limit counts subjects, and a `failures` limit counts mistakes.

The promises don't cover a `request` that you allow with `onStorageError: 'allowed'`, or your own action, which the guard doesn't make happen once.

A change that keeps one of these promises belongs in the code. One that makes a rare refusal rarer has to be worth its storage calls.

## Consequences

These are accepted:

- **An answer that waits uses a try.** When a shared limit is full, `respond` says when to try again. With no tries left, the user needs another challenge.
- **A provider that can check a code only once** says no to the same code after a wait. The user needs another challenge. If two copies of an answer arrive together, one can count as a mistake, and on the last try it can end the challenge.
- **An outside limiter counts each right answer**, so one that is sent again counts again.
- **A provider can be asked twice** about one answer.
- **If storage's reply to the exchange is lost, or comes after `timeoutMs`**, `respond` refuses though the challenge is used up. The user needs another challenge.
- **If the guard's own reply is lost, so is the grant.** The user is challenged again.
- **A refused call may have done part of its work**, such as counting towards a limit.

If `respond` often reports `window_full`, the shared limit is too low for the traffic. Raise it before anything else.
