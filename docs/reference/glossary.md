# Glossary

Each term names one thing. The words after _Avoid_ would blur it, and `bun run check:docs` flags them in prose.

## Who and what

**Intent**: one thing somebody wants to do. A resource, subject, action and metadata, and nothing else: exactly what gets hashed. Every call to the guard takes one.

**Resource**: the kind of thing being acted on, such as `account`, `order` or `payment`. A classifier, never an identifier.
_Avoid_: entity

**Subject**: which one, such as an account's id.

**Action**: what is being done to it, such as `change`. Always a plain name.

**Metadata**: the particulars of the action that must not change, such as an amount. If one changes, the code is useless.

**Signal**: something that says who is asking or from where, such as a device or an IP. It is passed beside the intent, and may change between calls.
_Avoid_: actor, principal, feature

**Challenge id**: `challenge.id`. Made by the guard for one challenge. The caller sends it back with the answer. Not a login session, and not the grant's id.
_Avoid_: session id

## The rules

**Strategy**: the rules for one action. Any part can be worked out on the fly. Its level is `open` or `sensitive`.
_Avoid_: policy, ruleset

**Mode**: whether a strategy applies: `enforce`, `observe`, `off` or `closed`.

**Limit**: a maximum count in a rolling window, per signal, per subject or per action.
_Avoid_: quota, throttle

## The flow

**Request**: the caller asks to act.

**Result**: what `request`, `respond` and `redeem` give back. **Allowed**, or not. If not, it may carry a `challenge` to answer or a `retryAfter` to wait for. With neither, stop. From `respond`, an allowed one carries a `grant`.
_Avoid_: granted, pending

**Challenge**: the question the caller must answer, to prove they are the owner. MFA is one kind. A challenge port issues it.
_Avoid_: puzzle

**Local**: in the app that runs the guard. **Remote**: in another service, called over the network. An issuer can be either, and so can the delivery of its codes.

**Downstream server**: the one that talks to the user, and calls `request` and `respond`. **Upstream server**: the one that performs the action, and calls `redeem`. One server can be both.

**Issuer**: whatever holds the secret, makes the codes and checks them. It is a challenge port. A **code** is only the digits that the user types.

**Answer**: what the person gives to a challenge, such as a code. `respond` sends it, and a challenge port verifies it.

**Grant**: proof, for one use, that the guard allowed one exact intent. `respond` returns it when a challenge is passed. With `grants: 'always'`, `request` returns one too, which does not count as a passed challenge. It has an id of its own and a time to live.
_Avoid_: elevation, elevated, voucher

**Redeem**: use a grant, in the service that performs the action. It works once.
_Avoid_: consume, consumed, spend

**Run**: a shortcut. Request or respond, then redeem, then act, in one call. It gives back what act returned.

## When things go wrong

**Failure**: a failed `respond`, or something you pass to `reportFailure`.

**Source**: where requests come from, as one value of a signal: this device, or this IP.

**Strike**: one step up the escalation ladder.
_Avoid_: demerit

**Escalation**: the ladder a source climbs: wait, challenge, block, ban.

**Wait**: a short refusal for one strategy, or for those that share strikes.
_Avoid_: backoff, cooldown

**Block**: a refusal by every strategy, with an end.

**Ban**: a refusal by every strategy, with or without an end.

**Protect**: challenge everyone who touches a subject, in every action that has a challenge, and refuse nobody.

**Decoy**: a challenge that was never sent, because the caller's details were wrong. It looks the same as a real one, but no answer to it is right.

**Share**: how many of a subject's challenges one device or address may use.
