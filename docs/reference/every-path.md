# Every path

One map holds every check and every result. Each picture below is the same map, with one path lit up.

Every path is run against the real guard by [a test](../../test/paths.test.ts), which also fails if any result on the map has no picture. The pictures are drawn from [`tools/map.mjs`](../../tools/map.mjs). Change that, then run `bun run diagrams`.

![The whole map](../../assets/paths/00-whole-map.svg)

- Checks are drawn in order. The caller's own checks run together, and limits that others share come after. The first refusal ends the call.
- On an open action, a challenge that could not be issued still gives a `challenge`. The reply never shows whether the details were right.
- Exact counts, such as 20 in a minute, are the defaults.
- The pictures show the longest route, where another service performs the action and calls `redeem`. In one place, there is no `redeem`: you act as soon as `request` or `respond` allows it.

## Modes

### Enforce, open action

Within every limit, so nothing is asked.

![Enforce, open action](../../assets/paths/01-enforce-open.svg)

1. `request`: **allowed**. Every check passes.
2. `redeem`: **allowed**. Nothing to redeem. The action runs.

### Enforce, sensitive action

Prove it, then do it once.

![Enforce, sensitive action](../../assets/paths/02-enforce-sensitive.svg)

1. `request`: **denied, challenge**. A challenge is issued: a code is sent.
2. `respond`: **allowed**. The answer is right. The challenge becomes a grant.
3. `redeem`: **allowed**. The grant is wiped, and the action runs once.

### Observe

Everyone gets through. Events say what would have happened.

![Observe](../../assets/paths/03-observe.svg)

1. `request`: **allowed**. The checks run and are recorded. Nobody is stopped.
2. `redeem`: **allowed**. The action runs, unprotected.

### Off

Nothing is checked.

![Off](../../assets/paths/04-off.svg)

1. `request`: **allowed**. No checks at all.
2. `redeem`: **allowed**. The action runs, unprotected.

### Closed

The action is paused. Everyone is refused.

![Closed](../../assets/paths/05-closed.svg)

1. `request`: **denied**. Refused before any check.

### Switched to off in mid-flow

A challenge was issued, then the mode changed.

![Switched to off in mid-flow](../../assets/paths/06-to-off.svg)

1. `request`: **denied, challenge**. A challenge is issued: a code is sent.
2. `respond`: **allowed**. Any answer passes.
3. `redeem`: **allowed**. The action runs, unprotected.

### Switched to observe in mid-flow

A challenge was issued, then the mode changed.

![Switched to observe in mid-flow](../../assets/paths/07-to-observe.svg)

1. `request`: **denied, challenge**. A challenge is issued: a code is sent.
2. `respond`: **allowed**. Any answer passes.
3. `redeem`: **allowed**. The action runs, unprotected.

### Closed before the answer

Closing stops work already in progress.

![Closed before the answer](../../assets/paths/08-closed-before-respond.svg)

1. `request`: **denied, challenge**. A challenge is issued: a code is sent.
2. `respond`: **denied**. Refused, even with the right answer.

### Closed just before the action

The mode is checked on every call.

![Closed just before the action](../../assets/paths/09-closed-before-redeem.svg)

1. `request`: **denied, challenge**. A challenge is issued: a code is sent.
2. `respond`: **allowed**. The answer is right. The challenge becomes a grant.
3. `redeem`: **denied**. The action does not run.

### No strategy to use

The flag service is down, with no last good strategy and no default.

![No strategy to use](../../assets/paths/10-no-strategy.svg)

1. `request`: **denied**. Refused.

## Refused at the start

### Banned

Lasts until the ban ends or you lift it.

![Banned](../../assets/paths/11-banned.svg)

1. `request`: **denied**. No time is given.

### Blocked

A long wait, with a time.

![Blocked](../../assets/paths/12-blocked.svg)

1. `request`: **denied, wait**. retryAfter says how long is left.

### A signal is missing

A limit names a device, and the call has none. Every named signal is required.

![A signal is missing](../../assets/paths/13-signal-missing.svg)

1. `request`: **denied**. Refused before anything is counted.

### Storage is down

The safe default: refuse.

![Storage is down](../../assets/paths/14-storage-down.svg)

1. `request`: **denied**. Refused.

### Storage is down, and you allow it

Open actions can set onStorageError to allowed.

![Storage is down, and you allow it](../../assets/paths/15-storage-down-allowed.svg)

1. `request`: **allowed**. Let through, unchecked.

## Limits and escalation

### A full limit: wait

onHit: wait. No strike.

![A full limit: wait](../../assets/paths/16-limit-wait.svg)

1. `request`: **denied, wait**. retryAfter says when a place opens.

### Your own limiter is full

A limit counted by rate-limiter-flexible, or yours.

![Your own limiter is full](../../assets/paths/17-limit-external.svg)

1. `request`: **denied, wait**. The limiter supplies the time.

### Escalate to a wait

onHit: escalate. This strike lands on a wait step.

![Escalate to a wait](../../assets/paths/18-step-wait.svg)

1. `request`: **denied, wait**. One strike.

### Escalate to a challenge

An open action now challenges this source.

![Escalate to a challenge](../../assets/paths/19-step-challenge.svg)

1. `request`: **denied, challenge**. One strike, and a challenge is issued.
2. `respond`: **allowed**. The answer is right. The challenge becomes a grant.
3. `redeem`: **allowed**. The grant is wiped, and the action runs once.

### A shared limit is full by the time they answer

A challenged source counts towards shared limits only once it passes.

![A shared limit is full by the time they answer](../../assets/paths/20-shared-full.svg)

1. `request`: **denied, challenge**. One strike, and a challenge is issued. Shared limits are left alone.
2. `respond`: **denied, wait**. The same answer works once there is room.

### Escalate to a block

This strike lands on a block step.

![Escalate to a block](../../assets/paths/21-step-block.svg)

1. `request`: **denied, wait**. One strike.

### Escalate to a ban

The last step.

![Escalate to a ban](../../assets/paths/22-step-ban.svg)

1. `request`: **denied**. No time is given.

### Protect the subject

Too many tries on one subject. Its owner passes a challenge and carries on.

![Protect the subject](../../assets/paths/23-protect.svg)

1. `request`: **denied, challenge**. Everyone is challenged for this subject.
2. `respond`: **allowed**. The answer is right. The challenge becomes a grant.
3. `redeem`: **allowed**. The grant is wiped, and the action runs once.

### Asked again during a wait

Asking early never shortens it.

![Asked again during a wait](../../assets/paths/24-still-waiting.svg)

1. `request`: **denied, wait**. The time that is left.

### 20 requests in a minute

Ignoring a wait or a challenge that fast jumps straight to block.

![20 requests in a minute](../../assets/paths/25-burst.svg)

1. `request`: **denied, wait**. Skips the steps between.

### Ignored a challenge 50 times

Counted over an hour.

![Ignored a challenge 50 times](../../assets/paths/26-persist.svg)

1. `request`: **denied, wait**. Moves up one step: here, a block.

### Asked again during a challenge

The first challenge is still waiting for an answer.

![Asked again during a challenge](../../assets/paths/27-challenge-open.svg)

1. `request`: **denied, challenge**. Not issued again. This request counts as ignoring it.
2. `respond`: **allowed**. The answer is right. The challenge becomes a grant.
3. `redeem`: **allowed**. The grant is wiped, and the action runs once.

## Issuing the challenge

### Already proved it

You still hold a grant for this exact intent, and send it.

![Already proved it](../../assets/paths/28-grant-held.svg)

1. `request`: **allowed**. No second challenge.
2. `redeem`: **allowed**. The grant is wiped, and the action runs once.

### Nobody to ask

A sensitive action, and your provider finds nobody for this subject.

![Nobody to ask](../../assets/paths/29-no-recipient.svg)

1. `request`: **denied**. Refused.

### Wrong details, same reply

An open action under protection. The reply never shows that the details are wrong.

![Wrong details, same reply](../../assets/paths/30-decoy.svg)

1. `request`: **denied, challenge**. Looks the same as a challenge being issued.
2. `respond`: **denied, challenge**. No answer can be right.

### Same intent asked twice

A refresh that kept its challenge id.

![Same intent asked twice](../../assets/paths/31-already-sent.svg)

1. `request`: **denied, challenge**. A challenge is issued: a code is sent.
2. `request`: **denied, challenge**. Not issued again. The first challenge still works.
3. `respond`: **allowed**. The answer is right. The challenge becomes a grant.
4. `redeem`: **allowed**. The grant is wiped, and the action runs once.

### The challenge id was lost

A refresh that kept nothing. The guard cannot tell it is the same person.

![The challenge id was lost](../../assets/paths/32-lost-id.svg)

1. `request`: **denied, challenge**. A challenge is issued: a code is sent.
2. `request`: **denied, challenge**. A second challenge, with a new challenge id.
3. `respond`: **allowed**. The second answer works with the second challenge id.
4. `redeem`: **allowed**. The grant is wiped, and the action runs once.

### A changed mind

The same challenge id, with a different intent.

![A changed mind](../../assets/paths/33-replaced.svg)

1. `request`: **denied, challenge**. A challenge is issued: a code is sent.
2. `request`: **denied, challenge**. The first challenge ends, and a new one is issued.
3. `respond`: **denied**. The first intent is refused.

### Too many challenges for one subject

A subject has a set number an hour, and each source has a share.

![Too many challenges for one subject](../../assets/paths/34-too-many-codes.svg)

1. `request`: **denied, wait**. retryAfter says when.

### Issuing failed

Your email or text service is down. Asking again tries again.

![Issuing failed](../../assets/paths/35-send-failed.svg)

1. `request`: **denied**. Refused.

## Answering

### A wrong answer, then the right one

One mistake costs one try.

![A wrong answer, then the right one](../../assets/paths/36-wrong-then-right.svg)

1. `request`: **denied, challenge**. A challenge is issued: a code is sent.
2. `respond`: **denied, challenge**. Try again.
3. `respond`: **allowed**. The answer is right. The challenge becomes a grant.
4. `redeem`: **allowed**. The grant is wiped, and the action runs once.

### Out of tries

The challenge ends, and the source gets a strike.

![Out of tries](../../assets/paths/37-out-of-tries.svg)

1. `request`: **denied, challenge**. A challenge is issued: a code is sent.
2. `respond`: **denied**. A new request issues a new challenge.

### The challenge expired

Five minutes, unless you change it.

![The challenge expired](../../assets/paths/38-code-expired.svg)

1. `request`: **denied, challenge**. A challenge is issued: a code is sent.
2. `respond`: **denied**. A new request issues a new challenge.

### A signal is missing from the answer

Every call needs the same signals.

![A signal is missing from the answer](../../assets/paths/39-respond-missing.svg)

1. `request`: **denied, challenge**. A challenge is issued: a code is sent.
2. `respond`: **denied**. Refused. No try is used.

### Banned before answering

Bans come before answers.

![Banned before answering](../../assets/paths/40-respond-banned.svg)

1. `request`: **denied, challenge**. A challenge is issued: a code is sent.
2. `respond`: **denied**. Refused.

### Blocked before answering

No try is used.

![Blocked before answering](../../assets/paths/41-respond-blocked.svg)

1. `request`: **denied, challenge**. A challenge is issued: a code is sent.
2. `respond`: **denied, wait**. retryAfter says how long is left.

### Storage fails while answering

respond always refuses when it cannot check.

![Storage fails while answering](../../assets/paths/42-respond-storage-down.svg)

1. `request`: **denied, challenge**. A challenge is issued: a code is sent.
2. `respond`: **denied**. Refused.

### Your provider is down

It could not say whether the answer is right, so it never counts as right.

![Your provider is down](../../assets/paths/43-checker-down.svg)

1. `request`: **denied, challenge**. A challenge is issued: a code is sent.
2. `respond`: **denied, challenge**. One try is used.

## Using the grant

### The same grant twice

A double click, or two servers at once.

![The same grant twice](../../assets/paths/44-used-twice.svg)

1. `request`: **denied, challenge**. A challenge is issued: a code is sent.
2. `respond`: **allowed**. The answer is right. The challenge becomes a grant.
3. `redeem`: **allowed**. The grant is wiped, and the action runs once.
4. `redeem`: **denied**. The action does not run again.

### The same grant twice, on an open action

A grant that is sent has to be good, even where none is needed.

![The same grant twice, on an open action](../../assets/paths/45-open-used-twice.svg)

1. `request`: **denied, challenge**. One strike, and a challenge is issued.
2. `respond`: **allowed**. The answer is right. The challenge becomes a grant.
3. `redeem`: **allowed**. The grant is wiped, and the action runs once.
4. `redeem`: **denied**. The action does not run again.

### A grant for every allowed request

grants: always, for an open action that another service performs.

![A grant for every allowed request](../../assets/paths/46-grant-each-time.svg)

1. `request`: **allowed**. Every check passes, and it comes with a grant.
2. `redeem`: **allowed**. The grant is wiped, and the action runs once.

### No grant, where one is always given

With grants: always, redeem never takes the word of whoever calls it.

![No grant, where one is always given](../../assets/paths/47-grant-left-out.svg)

1. `request`: **allowed**. Every check passes, and it comes with a grant.
2. `redeem`: **denied**. The grant was not passed on, so the action does not run.

### The intent changed

The details differ from the ones approved.

![The intent changed](../../assets/paths/48-details-changed.svg)

1. `request`: **denied, challenge**. A challenge is issued: a code is sent.
2. `respond`: **allowed**. The answer is right. The challenge becomes a grant.
3. `redeem`: **denied**. The action does not run.

### The grant is too old

Ten minutes, unless you change it.

![The grant is too old](../../assets/paths/49-grant-late.svg)

1. `request`: **denied, challenge**. A challenge is issued: a code is sent.
2. `respond`: **allowed**. The answer is right. The challenge becomes a grant.
3. `redeem`: **denied**. The action does not run.

### Protected in the meantime

It was open when asked. By the time it ran, it needed a challenge.

![Protected in the meantime](../../assets/paths/50-now-protected.svg)

1. `request`: **allowed**. Every check passes.
2. `redeem`: **denied**. The action does not run.

### A signal is missing before the action

Every call needs the same signals.

![A signal is missing before the action](../../assets/paths/51-redeem-missing.svg)

1. `request`: **denied, challenge**. A challenge is issued: a code is sent.
2. `respond`: **allowed**. The answer is right. The challenge becomes a grant.
3. `redeem`: **denied**. The action does not run. The grant is kept.

### Banned before the action

Bans are checked on every call.

![Banned before the action](../../assets/paths/52-redeem-banned.svg)

1. `request`: **denied, challenge**. A challenge is issued: a code is sent.
2. `respond`: **allowed**. The answer is right. The challenge becomes a grant.
3. `redeem`: **denied**. The action does not run.

### Blocked before the action

The grant is kept for later.

![Blocked before the action](../../assets/paths/53-redeem-blocked.svg)

1. `request`: **denied, challenge**. A challenge is issued: a code is sent.
2. `respond`: **allowed**. The answer is right. The challenge becomes a grant.
3. `redeem`: **denied, wait**. The action does not run.

### Told to wait before the action

Only open actions check this.

![Told to wait before the action](../../assets/paths/54-redeem-waiting.svg)

1. `request`: **allowed**. Every check passes.
2. `redeem`: **denied, wait**. The action does not run.

### Storage fails before the action

redeem always refuses when it cannot check.

![Storage fails before the action](../../assets/paths/55-redeem-storage-down.svg)

1. `request`: **denied, challenge**. A challenge is issued: a code is sent.
2. `respond`: **allowed**. The answer is right. The challenge becomes a grant.
3. `redeem`: **denied**. The action does not run.

## Failures only you can see

### A wrong password

The guard says yes, then your own check says no.

![A wrong password](../../assets/paths/56-failure-counted.svg)

1. `request`: **allowed**. Every check passes.
2. `report`: **counted**. One failure is counted.

### Too many failures from one source

The source moves up a step.

![Too many failures from one source](../../assets/paths/57-failure-escalates.svg)

1. `request`: **allowed**. Every check passes.
2. `report`: **a step up**. Its next request is told to wait.

### Too many failures on one subject

The subject is protected. Its owner passes a challenge and carries on.

![Too many failures on one subject](../../assets/paths/58-failure-protects.svg)

1. `request`: **allowed**. Every check passes.
2. `report`: **challenged**. From now on, everyone is challenged for it.
