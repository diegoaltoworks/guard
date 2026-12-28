# Challenges

A challenge asks the caller to prove they own the account. You supply the sending, and the guard handles the time limit, the tries and single use.

| The code is made and checked                 | It is kept                                 | Use                                                 |
| -------------------------------------------- | ------------------------------------------ | --------------------------------------------------- |
| Locally                                      | Nowhere: it is worked out from your secret | [`localIssuer`](#localissuer)                       |
| Locally                                      | In your database                           | [`storedCode`](#storedcode)                         |
| Locally                                      | In memory, for one process or tests        | [`memoryChallenge`](#memorychallenge)               |
| Remotely                                     | Wherever the remote service likes          | [`remoteIssuer`](#remoteissuer)                     |
| Some other way, such as an authenticator app |                                            | [Write a challenge](../guides/write-a-challenge.md) |

## localIssuer

Sends a code of 6 digits. The code is worked out from your secret and the challenge id, so there is nothing to store. [Where the code lives](../guides/local-issuer-remote-delivery.md#where-the-code-lives) explains how.

```ts
localIssuer({
  secret: process.env.CODE_SECRET!, // at least 32 characters
  send: async ({ code, challenge }) => {
    const owner = await findOwner(challenge); // your records
    if (!owner?.email) return false;
    await sendEmail({ to: owner.email, text: `Use ${code} to change your email.` });
    return true;
  },
});
```

## storedCode

Keeps a keyed hash of each code in your database. A row is removed once its challenge has been passed. Clear out the rest on a schedule, by `expiresAt`.

```ts
storedCode({
  secret,
  send,
  store: {
    save: ({ id, codeHash, expiresAt }) =>
      db.insert('challenge_codes', { id, codeHash, expiresAt }),
    find: ({ id }) => db.findById('challenge_codes', id),
    remove: ({ id }) => db.delete('challenge_codes', id),
  },
});
```

## memoryChallenge

The same, with the codes in this process. For tests, or an app that runs as one process: a code sent by one server is unknown to the others, and a restart forgets them all.

```ts
const guard = createGuard({
  storage: memoryStorage(),
  secret,
  strategies: {
    changeEmail: { level: 'sensitive', limits, challenge: { by: memoryChallenge({ send }) } },
  },
});
```

`send` gets the code, as in the others. In a test, keep it in a variable, and answer with it.

## remoteIssuer

Calls a remote service over HTTPS, which makes, sends and checks the code. [Remote issuer](../guides/remote-issuer.md) shows both sides.

```ts
remoteIssuer({
  url: 'https://issuer.internal',
  headers: () => ({ authorization: `Bearer ${token}` }), // the service must refuse anyone else
});
```

The address must be HTTPS, except on localhost. For a network that encrypts traffic itself, such as a service mesh, set `allowHttp: true`.

| Call                | The remote service replies                                           |
| ------------------- | -------------------------------------------------------------------- |
| `POST {url}/issue`  | `{ "sent": true }`, or `{ "sent": false }` if there is nobody to ask |
| `POST {url}/verify` | `{ "verified": true }` or `{ "verified": false }`                    |

Errors, timeouts, redirects and any other reply never allow anything. It receives `answer` as the thing to check, along with the signals, the subject, the action and the metadata, so it must be one you trust.

## Rules for any challenge

**It must prove that the caller is the owner.** A code sent to them does, and so does an authenticator app. A check that the caller is human, such as a CAPTCHA, does not: do that before you call the guard. If you have no way to challenge anyone, read [Work without a challenge](../guides/work-without-a-challenge.md).

`issue` returns `false` if there is nobody to ask, or if a detail in `metadata` is wrong. On a sensitive action the guard then refuses. On an open one it still answers with a `challenge`, so nobody learns which detail was wrong.

If `verify` throws, nothing is allowed. A challenge that must hand data to the browser, such as a passkey, does not fit this port. When a challenge is discreet, prefer one that verifies locally: a slow remote check can reveal, by its delay, that the details were right.
