# Carry the challenge

When the guard asks for a code, the result carries a `challenge` with an `id`. The caller sends it back with the answer. That is all it is.

```ts
const asked = await guard.request({ intent, signals });
// { allowed: false, challenge: { id: '3d55d812-...' } }
if (!asked.challenge) return asked; // nothing to answer

// Later, in the next request. The caller sends { ...challenge, answer }
const answered = await guard.respond({ intent, signals, challenge });
if (!answered.allowed) return answered;
// Go ahead, once
```

|                   |                                                                            |
| ----------------- | -------------------------------------------------------------------------- |
| Who makes it      | The guard. A new random id for every challenge                             |
| When there is one | Only when a code was asked for. An action that needs no code never has one |
| What it proves    | That this is the caller who asked. Not who they are                        |
| How long it lasts | As long as the code, or until it is answered                               |
| Is it secret?     | Treat it as private. It is no use without the answer                       |

It is not a login session. The guard knows nothing about your logins, and never needs to.

## The shape is the same everywhere

```text
caller  the details                       ->  you  request
caller  <- challenge { id }               <-  you
        the person reads the code
caller  the same details, challenge { id, answer }  ->  you  respond, run the action
```

You keep nothing between the two calls, so any server can handle the second one. What differs is only where the caller holds the id while the person finds the code.

## Pass the grant on

A right answer ends the challenge, and `respond` returns a `grant` with an id of its own. If another service performs the action, pass it the grant. That service calls `redeem`, which works once.

- **Keep it on your side.** Pass it from the server that called `respond` to the service that calls `redeem`. The client has no use for it.
- **Pass on whatever you were given**, even nothing. `redeem` knows whether a grant is needed.
- **Keep it if the service could not be reached.** Until it is redeemed or runs out, you can try again with the same one.

## Browser

Hold it in a variable. It arrives in the body of the first reply, and goes back in the body of the next request.

- **To survive a refresh**, put it in `sessionStorage` with the details it belongs to. Remove it when the action is done. [examples/client.ts](../../examples/client.ts) takes it as `challenge`.
- **Not in a cookie or `localStorage`.** Two tabs would share it, and each would overwrite the other's.
- **Not in a URL.** Addresses end up in history, logs and referrers.

## Mobile app

Hold it in memory. People leave the app to read the code, and the phone may close it meanwhile, so save it with the details in the app's own storage. Remove both when the action is done, or after five minutes.

## Server to server

A partner's server calls yours for a person. The partner passes both things along: your `challenge` out to their app, then the same with its answer back to you.

![The partner's app and server pass the details to you, and your challenge back. The code goes from you straight to the user.](../../assets/diagrams/png/overview-partner.png)

- **The code still goes to the person**, from you, at the address in your records. The partner never chooses where.
- **Say who is calling.** Set a signal such as `partner` from their API key, and add a limit for it. Their server's `ip` is shared by all their users, so do not escalate on it.
- **Nobody there to read a code?** A nightly job cannot answer. Use an open action with a limit per partner, and let the API key be the proof. Or write a [challenge port](../reference/challenges.md) that checks a signature instead of a code.

## Someone else's screen

![The agent's screen holds the challenge. The code goes to the user, who reads it out, and the agent types it in.](../../assets/diagrams/png/overview-agent.png)

In a call centre, the agent's screen holds the id and the code goes to the user. The user reads it out. The agent cannot approve anything alone. A kiosk works the same way.

## If it goes missing

| What happens                                    | Result                                                     |
| ----------------------------------------------- | ---------------------------------------------------------- |
| Asked again **with** the id, same intent        | The same id, and no second code                            |
| Asked again **without** it                      | A new code and a new id. Each code works only with its own |
| Asked with the id, but a different intent       | The old code ends. A new one is sent                       |
| The id is made up, or has expired               | Refused by `respond`. `request` starts afresh              |
| Another service needs the grant, and it is lost | A new code. The challenge ended when it was answered       |

Without the id, the guard cannot tell that it is the same person. So a lost id costs one more code, and never any safety. It does use up part of [the caller's share of codes](../escalation.md#codes-are-shared-out).
