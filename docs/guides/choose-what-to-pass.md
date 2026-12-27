# Choose what to pass

Every call takes one **intent**: something somebody wants to do. Beside it goes who is asking: the **signals**. Each fact has one home.

|                                 | `metadata`, in the intent           | `signals`, beside it                |
| ------------------------------- | ----------------------------------- | ----------------------------------- |
| Says                            | What is being done                  | Who is asking, and from where       |
| Example                         | `{ newEmail: 'new@example.com' }`   | `{ device, ip, client: 'web' }`     |
| Used for                        | Tying a code to exactly this action | Counting, blocking and banning      |
| If it changes before the answer | The code is useless                 | Nothing breaks                      |
| Comes from                      | Your records and the request        | The connection, and your own server |

The intent is exactly what gets hashed and approved. Signals stay out of it for one reason. A new email address must not change between the code being sent and the action running. An IP address often does: a phone moves from wifi to mobile in the middle.

To decide where a fact goes, ask: **if this changed, should the code still work?** If yes, it is a signal. If no, it is metadata.

## What you never pass

- **A login session.** Check it yourself, before the guard. `allowed` never means that someone is logged in.
- **Where to send the code.** Your challenge provider looks up who owns the subject. No field for it means nobody can fill it in from the request.
- **An id of your own.** The guard makes a [challenge id](carry-the-challenge.md) when it needs one, and you send it back.

If your provider must check a detail before it sends, such as a postcode, put that in `metadata`.

## The standard signals

| Signal      | What it is                                             | Watch out                          |
| ----------- | ------------------------------------------------------ | ---------------------------------- |
| `device`    | An id you issued, in a signed cookie                   | Deleting the cookie gets a new one |
| `ip`        | The address, as seen by a proxy you trust              | Shared by many people              |
| `userAgent` | The `User-Agent` header                                | The caller can send anything       |
| `hostname`  | The host name the request came in on                   | Shared by everyone on that site    |
| `client`    | Which of your apps: `web`, `ios`                       | Shared by everyone using that app  |
| `channel`   | How it reached you: `online`, `call-centre`, a partner | Shared by everyone on that channel |

Three more names can be used in `per`, and you never pass them:

| `per`     | Counts                                |
| --------- | ------------------------------------- |
| `ipAgent` | `ip` and `userAgent` together         |
| `subject` | The thing itself, such as one account |
| `action`  | Everyone doing this action            |

On a shared signal, use `onHit: 'wait'`. Escalating would block every user on that app or site.

## Collect them once

Write one function that turns a request into signals. Use it in every endpoint, and pass the same object to every call.

```ts
const { signals } = callerFrom(req);

await guard.request({ intent: { resource, subject, action, metadata }, signals });
```

[`examples/server.ts`](../../examples/server.ts) has a complete `callerFrom`, with a signed device cookie.

- **Issue the device id on the first visit**, before calling the guard. Otherwise a limit per `device` refuses every new visitor.
- **Add a limit per `ip` beside every limit per `device`.** It catches a caller who drops the cookie to get a new device each time.
- **Read the address from your own proxy.** A caller can write any `X-Forwarded-For` they like.
- **Never let the caller choose `client` or `channel`.** Set them in the server.

The same signals then reach everything: limits, escalation, bans, [functions in a strategy](vary-rules-by-request.md), and your challenge port, so a message can say which device asked. Events and logs hold the names only, never the values.

## Add your own

Declare it once. It is then checked everywhere, in `signals`, in `per` and in `escalation`.

```ts
declare module '@diegoaltoworks/guard' {
  interface Signals {
    partner?: string | undefined;
  }
}
```

You can declare your actions, challenges and limiters the same way. See [Types](../reference/types.md).

## If one is missing

The guard refuses. If a limit or an escalation names `device` and a call has none, the call is not allowed, with nothing to do next, in `request`, `respond` and `redeem`. Undefined, empty and anything that is not text all count as missing.

- Nothing is counted, and a grant already earned is kept.
- The event says `signal_missing`, and which one.
- In TypeScript, a misspelt `per` does not compile. One that arrives from a flag refuses every call.
- Signals that no limit or escalation names can be left out.

For a caller that has no device, such as a queue worker, give its action a strategy that does not ask for one.
