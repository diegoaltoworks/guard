# Local issuer, remote delivery

Use this when a remote service has your users' addresses and sends the messages.

|                                           |                                       |
| ----------------------------------------- | ------------------------------------- |
| **Local**, in the app that runs the guard | Makes the code, and checks the answer |
| **Remote**, in the delivery service       | Finds the address, and sends the code |

If the remote service should make and check the code too, see [Remote issuer](remote-issuer.md).

![The guard asks localIssuer to issue a code for a challenge id. It makes the code and passes it to a delivery service, which finds the address and sends it. Later the guard passes on the answer, and localIssuer works the code out again to check it.](../../assets/diagrams/png/overview-remote_delivery.png)

The message can be an email, an SMS, a WhatsApp message or anything else. The guard doesn't know which.

## Local: the app that runs the guard

`localIssuer` makes the code (step 3). You supply `send`, which calls the delivery service (step 4):

```ts
const local = localIssuer({
  secret: process.env.CODE_SECRET!,
  send: remoteDelivery({ url: 'https://messages.internal/send', token }),
});
```

`remoteDelivery` is a short function in [examples/remote-services.ts](../../examples/remote-services.ts). It posts this, and waits for the reply (step 7):

```json
{
  "resource": "account",
  "subject": "acc_1",
  "action": "changeEmail",
  "metadata": { "newEmail": "new@example.com", "sendBy": "sms" },
  "code": "204913"
}
```

The action and metadata let the message say what the code approves. `sendBy` is there if you [let the user choose how](write-a-challenge.md#let-the-user-choose-how).

## Remote: the delivery service

One endpoint, with nothing to store. It finds the address, sends the code and replies (steps 5 to 7):

```ts
const to = await addressOf({ resource, subject, by: metadata.sendBy ?? 'email' }); // step 5
if (!to) return { sent: false };
await sendMessage({ to, text: `Use ${code} to change your email to ${metadata.newEmail}.` }); // step 6
return { sent: true }; // step 7
```

There are three possible outcomes:

| What happened                             | It replies                    | A sensitive action gets | The event says     |
| ----------------------------------------- | ----------------------------- | ----------------------- | ------------------ |
| The message provider accepted the message | `{ "sent": true }`            | `challenge`             | `challenge_issued` |
| This user can't be sent a code            | `{ "sent": false }`           | Only `allowed: false`   | `no_recipient`     |
| Something failed                          | An error, or no reply in time | Only `allowed: false`   | `issue_error`      |

- **Wait for the provider before you reply.** A message in a queue is not sent yet. No answer works until the guard has been told `true`.
- **Accept calls only from the guard's app.** The guard limits how many codes are sent, and a direct call would skip those limits.
- **Look the address up from the resource and subject.** The guard never needs to know it.
- **Don't log the code.**

An open action always gets a `challenge`, so the reply never shows whether the details were right. The event still says what happened.

Only messages that were sent count towards the subject's hourly number. If one was sent but never arrives, the client calls `request` again without the old challenge, and a new code is sent.

## Where the code lives

The code is not stored anywhere. It is worked out from two things:

```text
code = HMAC(CODE_SECRET, challenge id), as 6 digits
```

To check an answer, `localIssuer` works the code out again and compares (step 13).

|                                    | Where it is                                                                               |
| ---------------------------------- | ----------------------------------------------------------------------------------------- |
| Code secret                        | On every server that calls `request` or `respond` for this action. The same value on each |
| Challenge id                       | In the guard's storage. The client has it too, and it is useless without the secret       |
| Code                               | In the message, and in memory while it is sent or checked                                 |
| Intent, expiry and number of tries | In the guard's storage, under the challenge id                                            |

Each challenge has a random id, so each has its own code. Time plays no part in the code: it expires because the guard's record of the challenge does. That record also counts the tries, so nothing needs to be written against the code itself.

When you change the code secret, codes that are already out stop working. The user asks for a new one.
