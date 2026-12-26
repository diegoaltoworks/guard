# Guides

Each page does one job. If you are new, start with [Getting started](../getting-started.md).

To find the setup that matches yours, use [Choose a flow](choose-a-flow.md): it has a drawing for each one.

## Protect an action

- [Protect a write](protect-a-write.md): payments, contact details and other changes
- [Protect an email change](protect-an-email-change.md): a worked example, from the first rule to live operation
- [Protect a login or a lookup](protect-a-login-or-lookup.md): actions that rarely need a challenge
- [Choose what to pass](choose-what-to-pass.md): which facts go where
- [Work without a challenge](work-without-a-challenge.md): when you have no way to reach the user

## Build the client

- [Build the client](build-the-client.md): what to send and what to show
- [Handle every flow](handle-every-flow.md): wrong codes, waits, lost connections and two tabs
- [Carry the challenge](carry-the-challenge.md): in a browser, an app or a partner's server

## Run it

- [Change rules live](change-rules-live.md): modes and flags
- [Run guard as a service](run-guard-as-a-service.md): one service with the storage and secrets, called by many apps
- [Run several copies](run-several-copies.md): deployments, timeouts, stopping and connections
- [Vary rules by request](vary-rules-by-request.md): stricter for large amounts, for example

## Connect your own services

- [Write a challenge](write-a-challenge.md): local and remote issuers, an authenticator app, or an approval
- [Local issuer, remote delivery](local-issuer-remote-delivery.md): this app makes and checks the code, another service sends it
- [Remote issuer](remote-issuer.md): another service makes, sends and checks the code
- [Write a storage adapter](write-a-storage-adapter.md): for a store that isn't included
- [Use rate-limiter-flexible](use-rate-limiter-flexible.md): how it compares, and using both
