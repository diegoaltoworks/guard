# Handle every flow

Each case a client can meet, what is sent, and what to show. Read [Build the client](build-the-client.md) first.

## 1. Straight through

The action is open, or the strategy is `off` or `observe`.

```text
client  POST { newEmail }  ->  server: request, run the action
client  <- 200 allowed
```

Show the result. There is no code box, so do not draw one in advance.

## 2. A code is needed

```text
client  POST { newEmail }  ->  server: request. A code is sent
client  <- 202 challenge { id }
        the person reads the code and types it
client  POST { newEmail, challenge { id, answer } }  ->  server: respond, run the action
client  <- 200 allowed
```

Send the `challenge` back exactly as it came, with the answer added. [Carry the challenge](carry-the-challenge.md) says where to hold it in a browser, an app or a partner's server.

Keep `newEmail` exactly as it was. If the person can still edit the form behind the code box, lock it.

Say what the code is for and where it went: "We've sent a code to a***@example.com to change your email". That is the current address, not the new one. Only name it if this person may already see it.

## 3. A wrong code

```text
client  POST { newEmail, challenge { id, answer } }  ->  server: respond
client  <- 202 challenge { id }
```

A `202` to a call that carried a code means it was wrong and there are tries left. Clear the box, keep the focus in it, and say "That code isn't right. Check it and try again."

Do not count tries in the client. The number is a setting, and the server knows it.

## 4. The code is finished

```text
client  POST { newEmail, challenge { id, answer } }  ->  server: respond
client  <- 403 stop
```

This code can no longer work. It ran out of tries, it expired, or the person started something else with the same challenge. The result does not say which.

Offer one button: "Send me a new code". It starts again at flow 2, with the same details. Do not press it for them.

## 5. Two at once

A person starts one change, then starts another in a second tab.

```text
tab 1   POST { newEmail: X }                   ->  202, id 1, code 1
tab 2   POST { newEmail: Y }                   ->  202, id 2, code 2
tab 2   POST { newEmail: Y, id 2, code 1 }     ->  202. Wrong code
tab 2   POST { newEmail: Y, id 2, code 2 }     ->  200 allowed
tab 1   POST { newEmail: X, id 1, code 1 }     ->  200 allowed
```

Each code works only with its own id, for its own details. A code can never approve something else. Two tabs are two approvals, and the message with each code says what it is for.

**If the person goes back and edits the form**, throw the code box away and send the new details with the old `challenge` and no answer. That ends the old code. Without the id, the old code stays good for the old details until it expires.

## 6. Wait

```text
client  POST { newEmail }  ->  server: request
client  <- 429 retryAfter 40
        40 seconds pass. Nothing is sent
        the button unlocks, and the person presses it
client  POST { newEmail }  ->  server: request
```

A full limit, a slow-down and a block all look like this. Only the number differs, and it can come back from either call.

- **Lock the button and count down.** Work from the time it ends, not from a counter: phones pause timers in the background.
- **Unlock, and stop there.** Do not send the action when the countdown ends.
- **Waiting is free.** Asking early does not shorten it, and enough early calls make it longer.
- **Change the words with the size.** Under two minutes: "Try again in 40 seconds". Longer: "Try again after 15:30", with another way to reach you.
- **A refresh loses the countdown.** That is fine. The next press gets the time that is left.

## 7. Stopped

```text
client  POST { newEmail }  ->  server: request
client  <- 403 stop
```

A `403` to the first call. The source is banned, the action is switched off, there is nobody to send a code to, or storage is down. The client cannot fix any of these.

Show one plain message and how to reach you. Remove the button. Do not say "banned": it is often a shared network, and the person did nothing wrong.

## 8. No reply

The connection drops, the request times out, or the server sends `5xx`.

**The action may have run.** The server finishes a call even if the phone goes into a tunnel.

- Say "We're not sure that worked", and link to the page that shows the current state.
- Never resend by yourself. The person looks first, then decides.
- A code box cannot be trusted now. If the action did not run, they start again and may need a new code.

The guard makes a right answer work once. It does not recognise a repeated action. For anything that moves money, the server also needs an idempotency key: see [Protect a write](protect-a-write.md).

## 9. A double click

Lock the button on the first press, and the form on the first submit. The example client ignores a call that does not fit the current view.

This is manners, not security. If two calls with the same code do reach the server, only one is accepted. The other may get a `403` after the action has run, so a client that does not lock can show a failure for something that worked.

## 10. The strategy changes

Your team switches an action from open to sensitive. The next call gets a `202` instead of a `200`.

There is nothing to deploy if the client draws every view for every action. So build all of them now, even for an action that never asks for a code today.

## Moments in between

**The person refreshes the page while a code is on its way.** If you kept the `challenge`, send the same details with it. You get a `202` and no second code, and the first code still works. If it is lost, a second code is sent, and only that one works in the new page. Say "Use the newest code".

**No code arrives.** Say "It can take a minute. Check your spam folder." After a minute, offer "Send a new code", with a new `guardedAction` and no id. Five an hour are sent for one account, so do not offer it sooner.

**The person gives up.** Close the box. There is nothing to cancel: the code expires by itself.

**The person returns to the page later.** After five minutes the code has expired. Forget the `challenge` and start from `ready`.

**The action fails after a correct code.** The server accepted the code, then could not save. The client sees flow 8. The code has been used, so a second attempt needs a new one.

## Test your client

Do each of these by hand, or in a browser test.

- [ ] Open action: done in one call, no code box
- [ ] Right code: done
- [ ] Wrong code: box stays, message shows
- [ ] Out of tries: offered a new code, and nothing sent until it is pressed
- [ ] Two tabs: each code works only in its own tab
- [ ] Wait: button locked, no calls during it, no call when it ends
- [ ] `mode: 'closed'`: plain message, no button
- [ ] Network cut during the second call: "not sure", and no repeat
- [ ] Double click: one call in the network panel
- [ ] Refresh with a code waiting: the first code still works if you keep the id, and the second if you do not
- [ ] Keyboard only, and with a screen reader

To see a wait quickly, set a limit to `max: 1, window: '30s'`. To see flow 4, set `maxTries: 1`.
