# Challenges are a port

Status: Accepted

## Context

Teams already have a way to send codes, a verification provider, or a service of their own.

## Decision

The port has `issue` and `verify`. The guard keeps the time limit, the tries, single use and the grant, so an adapter cannot get them wrong. A try is used up before the answer is checked. An optional method, `forget`, only tidies up.

## Consequences

- Any way to prove ownership fits, as long as the caller can answer with text.
- A challenge that must hand data to the browser, such as a passkey, does not fit.
