# Build the client

For whoever builds the screen: a web page, an app or a kiosk. This page covers what to send and what to show.

The client knows nothing about strategies. It sends the action, and the result says what to show next. The same client keeps working when a strategy changes.

![The client sends the action, then shows one of four things: done for 200, a code box for 202, a countdown for 429, or a full stop for 403.](../../assets/diagrams/png/overview-client.png)

Both halves are in the repo, and [every numbered flow has a test](../../test/client.test.ts):

- [`examples/client.ts`](../../examples/client.ts): the client, with no framework.
- [`examples/server.ts`](../../examples/server.ts): the endpoint it talks to.

## The four rules

1. **One endpoint for each action, called once or twice.** First with the details, then with the same details plus the `challenge` and its answer.
2. **Never send anything by yourself.** Every call follows something the person did. No polling, no automatic retry.
3. **Never change the details between the two calls.** The code only works for the action it was sent for.
4. **Show what the result says.** The reason and the limits stay on the server.

## The contract

HTTP is not part of the guard. This is the mapping the examples use, and `toHttp` in `examples/server.ts` is the only code that knows it.

**Send**

```http
POST /accounts/42/email
Content-Type: application/json

{ "newEmail": "new@example.com" }
```

The second call adds the challenge from the first result, with the answer in it: `{ ...details, challenge: { ...challenge, answer } }`.

```json
{ "newEmail": "new@example.com", "challenge": { "id": "3d55d812-...", "answer": "482913" } }
```

**Receive**

`"allowed": false` means not done. What comes with it says what to do next: answer the `challenge`, wait for `retryAfter`, or stop.

| HTTP               | Body                                                          | Show                                                                                                                |
| ------------------ | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `202`              | `{ "allowed": false, "challenge": { "id": "3d55d812-..." } }` | The code box. Keep the `challenge`                                                                                  |
| `429`              | `{ "allowed": false, "retryAfter": 40 }`                      | A countdown of `retryAfter` seconds                                                                                 |
| `403`              | `{ "allowed": false }`                                        | A full stop. See [flow 4](handle-every-flow.md#4-the-code-is-finished) and [flow 7](handle-every-flow.md#7-stopped) |
| `200`              | `{ "allowed": true }`                                         | Done. The action has already run                                                                                    |
| `5xx`, or no reply |                                                               | "We're not sure that worked". See [flow 8](handle-every-flow.md#8-no-reply)                                         |

A `429` also carries `Retry-After`. A page on another origin can only read that header if the server exposes it, so prefer the body. A `429` from a CDN may have neither, so have a default, such as 60 seconds.

**What the server owns**

- Whether this person may touch this account at all. That is your own login, and the guard never sees it.
- Where the code goes. Your provider looks it up from the account: the current address, never the new one. Nothing a client sends can change that.
- `request`, `respond` and the action all happen behind that one endpoint. The client never sees a grant.

## Use the example client

```ts
const changeEmail = guardedAction({
  url: '/accounts/42/email',
  details: { newEmail: 'new@example.com' },
  render: (view) => {
    // draw one of: ready, sending, code, wait, stopped, unknown, done
  },
});

changeButton.onclick = () => changeEmail.start();
codeForm.onsubmit = (event) => {
  event.preventDefault();
  changeEmail.enter(codeInput.value);
};
```

| View                      | Draw                                                                            | The person can            |
| ------------------------- | ------------------------------------------------------------------------------- | ------------------------- |
| `ready`                   | The button                                                                      | Press it                  |
| `sending`                 | The button, locked                                                              | Nothing                   |
| `code`                    | The code box. If `wrong`, say so. Holds the `challenge`, if you want to keep it | Type a code               |
| `wait`                    | A countdown to `until`                                                          | Nothing until it ends     |
| `stopped`, `again: true`  | "That code no longer works", and a button for a new one                         | Ask for a new code        |
| `stopped`, `again: false` | "We can't do that online", and how to reach you                                 | Contact you               |
| `unknown`                 | "We're not sure that worked", and a link to check                               | Look at the current state |
| `done`                    | The result                                                                      | Carry on                  |

Make a new `guardedAction` when the details change. A cookie on the same origin is sent by itself. For anything else, add your token or `credentials` to the `fetch`.

## Login and lookup

These are open strategies with two differences. [Protect a login or a lookup](protect-a-login-or-lookup.md) has the server's side.

**A wrong password is your result, not the guard's.** The server checks it after the guard allows it, then calls `reportFailure`. It is not a guard result, so give it a status of its own, such as `401`: `toHttp` would send `403`. Show "Those details don't match" for a wrong name and a wrong password alike.

**A `202` proves nothing about the details.** When a subject is protected, every caller is asked for a code, and the reply is the same whether or not the details match. So write:

> If those details match, we've sent a code.

Use this wording in every case, and leave the address out, so that the page says the same thing for every caller.

## Words that work

| Moment                       | Say                                              | Not                                     |
| ---------------------------- | ------------------------------------------------ | --------------------------------------- |
| Code needed                  | "Enter the code we sent to a***@example.com"     | "Verification required"                 |
| Code needed, login or lookup | "If those details match, we've sent a code"      | "We've sent a code to a***@example.com" |
| Wrong code                   | "That code isn't right"                          | "2 tries left"                          |
| Code finished                | "That code no longer works. Send a new one?"     | "Session expired"                       |
| Wait                         | "Try again in 40 seconds"                        | "Too many requests"                     |
| Stopped                      | "We can't do that online. Call us on ..."        | "You are banned"                        |
| No reply                     | "We're not sure that worked. Check your account" | "Failed. Try again"                     |

## The code box

```html
<label for="code">6-digit code</label>
<input id="code" inputmode="numeric" autocomplete="one-time-code" aria-describedby="code-help" />
<p id="code-help" role="status">We've sent a code to a***@example.com.</p>
```

- `autocomplete="one-time-code"` lets a phone offer the code from a text message.
- `inputmode="numeric"` shows the number pad. Do not use `type="number"`: it can drop a leading zero.
- Use one box, not six. Pasting, screen readers and autofill all work better.
- Allow pasting, and trim spaces.
- Put messages in an element with `role="status"` so screen readers hear them. Do not announce every second of a countdown.

## Never

- Call the endpoint on a timer. While a code is waiting, 20 calls in a minute lead to a block or a ban.
- Retry on `429` or `5xx` in a shared HTTP library. Many do it by default. Turn it off for these endpoints.
- Put the code, the challenge id or the details in a URL. URLs end up in logs.
- Keep the code in browser storage, analytics or error reports.
- Rely on a hidden button. The check belongs on the server.

## Next

- [Handle every flow](handle-every-flow.md): what happens in each case, and a checklist for testing.
- [Carry the challenge](carry-the-challenge.md): where to keep it while the person finds the code.
