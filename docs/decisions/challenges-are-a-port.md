# Challenges are a port with two methods

Status: Accepted

## Context

Teams already have a way to send codes, a verification provider, or a service of their own.

## Decision

The port has `issue` and `verify`. The guard keeps the time limit, the tries, single use and the grant, so an adapter cannot get them wrong. A try is used up before the answer is checked. An optional third, `forget`, only tidies up.

## Consequences

- Three adapters ship: a derived code, a code in your database and a remote service.
- A challenge that hands data to the browser does not fit yet.
