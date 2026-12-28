# How it works

Guard sits between a request and the action it asks for. Before the action runs, it checks three things:

1. **Is the source within its limits?** Limits, blocks and bans answer that.
2. **Has the owner confirmed it?** A challenge answers that.
3. **Is that confirmation still unused?** A grant answers that, once.

![When request or respond allows it, your action can run. If another service performs it, respond gives a grant, and that service redeems it first. Storage holds the counts, the challenge and the grant.](../assets/diagrams/png/overview-flow.png)

The top row is the caller's path. The bottom row is what storage holds at each point.

## The three calls

| Call      | Asks                  | Allowed means                                             |
| --------- | --------------------- | --------------------------------------------------------- |
| `request` | May I do this?        | You are within the limits, and no challenge is needed     |
| `respond` | Is this answer right? | The challenge was passed. Act, once                       |
| `redeem`  | Is this grant good?   | It is real, unused and for exactly this action. Act, once |

When `request` or `respond` allows it, you can act. A right answer is accepted once, so a repeat is refused.

`redeem` is for a second service. `respond` returns a `grant`, and the service that performs the action uses it up. That way it checks for itself that a challenge was passed.

## The client carries the challenge

A person has to read a code between the first call and the second. Your server keeps nothing in the meantime. The client does:

1. The client sends the details. `request` answers `{ allowed: false, challenge: { id } }`.
2. The client keeps `challenge`, and asks the person for the code.
3. The client sends the same details again, with `challenge: { ...challenge, answer }`.
4. `respond` checks the answer, and you act.

## Where each call runs

The steps in each drawing are numbered, and the code uses the same numbers.

### In one place

A single endpoint does everything, and serves both of the client's calls.

![The client sends the details. The server calls request, and a code is sent. The client sends the code, the server calls respond, and then acts.](../assets/diagrams/png/overview-oneplace.png)

```ts
const result =
  challenge?.answer !== undefined
    ? await guard.respond({
        intent,
        signals,
        challenge: { id: challenge.id, answer: challenge.answer },
      }) // step 8
    : await guard.request({ intent, signals, challenge }); // step 2
if (!result.allowed) return result; // step 5

await saveEmail(newEmail); // step 10
return { allowed: true };
```

### In two places

The **downstream server** talks to the user and asks the guard. The **upstream server** performs the action. The downstream server passes the grant on.

![The downstream server calls request, then respond, and gets a grant. It sends the change and the grant to the upstream server, which calls redeem and then acts.](../assets/diagrams/png/overview-twoplaces.png)

```ts
// The downstream server
const answered = await guard.respond({ intent, signals, challenge }); // step 6
if (!answered.allowed) return answered;
return upstream.changeEmail({ accountId, newEmail, signals, grant: answered.grant }); // step 8
```

```ts
// The upstream server, just before the change
const redeemed = await guard.redeem({ intent, signals, grant }); // step 9
if (!redeemed.allowed) return redeemed;
await saveEmail(newEmail); // step 11
```

- Both use the same storage, the same `secret` and the same rules for the action. If they shouldn't both have access to that storage, [run guard as a service](guides/run-guard-as-a-service.md).
- The service builds the intent itself, from the change it is about to make.
- The service always calls `redeem`, with or without a grant. There is none when the action is switched off, or open with nothing asked, and guard knows when that is fine.
- A grant that is sent must be good, even where none is needed.
- The grant goes from one service to the other. The client never needs it.

#### An open action in another service

By default, an open action gives no grant unless there was a challenge. `redeem` then checks for blocks, bans and penalties, but it can't tell whether `request` was ever called, or whether a limit was full. The upstream server relies on the downstream one for that.

To have it check for itself, set `grants: 'always'` on the strategy:

```ts
const lookup = {
  level: 'open',
  grants: 'always',
  limits: [{ per: 'ip', max: 30, window: '1m' }],
} satisfies Strategy;
```

Every allowed `request` then returns a grant, and `redeem` refuses without one. It works once, for that exact intent, and lasts 10 minutes. It costs one more write to storage for each request, so leave it off when one app both asks and acts.

This grant says that the request was allowed, not that a challenge was passed. If the action needs a challenge by the time it is redeemed, it is refused.

## The shortcut: run

`run` does the one-place version in one call. It isn't for a distributed system, where one service asks and another acts.

![The server calls run twice. The second time, the guard checks the answer, redeems the grant and calls act, which is your action.](../assets/diagrams/png/overview-run.png)

```ts
// steps 2 and 8. The guard calls `act` at step 10
const done = await guard.run({ intent, signals, challenge, act: () => saveEmail(newEmail) });

if (done.challenge) return askForCode(done.challenge); // the client answers, and calls again
if (done.retryAfter !== undefined) return tryAgainIn(done.retryAfter);
if (!done.allowed) return stop();
return done.result; // what saveEmail gave back
```

It redeems the grant for you, just before it calls `act`. The client's part is the same either way.

## A grant is for one exact action

You describe an action as an **intent**: the resource, the subject, the action and its metadata. A challenge is tied to all of it.

```text
request A                ->  id 1, code 1
respond A, id 1, code 1  ->  allowed, grant 1
redeem B, grant 1        ->  not allowed. It was for A
redeem A, grant 1        ->  allowed, once
```

You send the intent with every call, and guard compares what you are about to do with what was approved. A payment approved for one amount runs for that amount only.

- Build the intent afresh from what your server is about to do.
- Leave out anything that changes by itself, such as the time, or no code will match.

## The ideas behind it

- **Escalate the source, protect the subject.** A device or an address can be blocked. An account is protected instead: a challenge is required, so its owner always has a way in. See [Escalation](escalation.md).
- **Results are brief, and events are detailed.** A result says what to do next. The cause goes to [events, logs and metrics](reference/metrics.md).
- **Refuse when unsure.** If storage is down, a sensitive action is refused.
- **Waiting is free.** Time passing never makes things worse for a caller.
- **Allowed is not authorised.** Your service still decides whether this person may touch that account.

## What is stored, and for how long

Guard stores hashes, never the details themselves.

| Stored                                                        | Lasts                                                                 |
| ------------------------------------------------------------- | --------------------------------------------------------------------- |
| Challenge                                                     | 5 minutes, or until answered or out of tries                          |
| Which answer was right, and which outside limiters counted it | 5 minutes                                                             |
| Grant                                                         | 10 minutes, or until redeemed                                         |
| Counts                                                        | The limit's window                                                    |
| Wait, block, protection                                       | What you set                                                          |
| Strikes                                                       | 24 hours after the last one                                           |
| Ban                                                           | What you set, or until you lift it                                    |
| A device or address that passed a challenge                   | 90 days, for [its share of codes](escalation.md#codes-are-shared-out) |

You can change most of these in [Configuration](reference/configuration.md).

## Details

<details>
<summary><b>What request checks, in order</b></summary>

1. Is any signal, the subject or the action banned or blocked?
2. Is a wait or a challenge active for this source?
3. Is any limit full?
4. Is a grant needed?

The caller's own device and address go first. Limits that everyone shares are counted only if the caller gets that far, so a refused call leaves shared limits unchanged. A source that must pass a challenge first counts towards them when it does. If one is full by then, `respond` answers with `retryAfter`, and the same answer works later while the challenge lasts.

</details>

<details>
<summary><b>Why a grant can be refused</b></summary>

- It was already used, or it ran out of time.
- The subject, the action or the metadata is different.
- It was sent with a `request` for something else, which ends it.
- A signal is banned or blocked. The grant survives that, in case the block ends first.
- Storage is down.

</details>

<details>
<summary><b>If your action fails after redeem</b></summary>

The grant is gone, and the caller must be challenged again. That is deliberate: redeeming afterwards could allow two writes.

</details>

[Choose a flow](guides/choose-a-flow.md) has a drawing for each way to set this up. [Every path](reference/every-path.md) has a picture of each possible outcome.
