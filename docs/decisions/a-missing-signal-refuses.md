# A missing signal refuses

Status: Accepted

## Context

A limit per `device` cannot be checked when a call has no device. Skipping the limit would make it optional for the caller, and would hide a misspelt name.

## Decision

If a limit or an escalation names a signal that a call does not have, the guard refuses, in `request`, `respond` and `redeem`. There is no setting to skip it. The standard signals are typed, and you add your own by declaring them once.

## Consequences

- A server must issue a device id before the first call, or new visitors are refused.
- Forgetting a signal is loud: every call is refused, and `signal_missing` says which one.
- A caller that has no device needs a strategy that does not name one.
- Signals are not hashed into the action, because an address can change between the code and the answer.
