# A grant is redeemed once

Status: Accepted

## Context

A challenge that opens a ten minute window allows many writes in that window.

## Decision

`redeem` reads and wipes the grant in one atomic step. A grant is tied to a subject and an exact action. `request` and `respond` do not use it up.

`respond` returns the grant, with an id of its own. The server that checks the answer passes it to the service that performs the action. Each step gives the next one what it needs.

A right answer is accepted once, so a server that performs the action itself can act on `respond` alone. `redeem` lets a second service check for itself.

## Consequences

- A service that acts on another's behalf without calling `redeem` relies on its caller.
- A write that fails after `respond` or `redeem` needs another challenge. The other order could allow two writes.
- The client never holds anything that `redeem` accepts.
- A grant that is lost before `redeem` cannot be found again from the challenge id. The user needs a new code.
- There is no grant when an action is open or switched off, so `redeem` takes it as optional. The service must always call `redeem`, and not decide by whether it has a grant.
- It does not replace an idempotency key.
- A grant that is sent must be good, whatever the level. An open action would otherwise accept a used one.
- On an open action, `redeem` can't tell whether `request` allowed anything. `grants: 'always'` closes that, for one more write on each request. It is off by default, because an app that asks and acts has no use for it.
- A grant from `request` and one from `respond` are stored as different things. The first never stands in for a passed challenge.
