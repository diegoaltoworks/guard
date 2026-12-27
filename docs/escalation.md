# Escalation

![A source climbs from wait to challenge to block to ban. A subject with too many failures becomes protected, then returns to normal.](../assets/diagrams/png/overview-escalation.png)

The top row is a ladder for one source, climbed one strike at a time. The bottom row is what happens to a subject with too many failures.

## The ladder

```ts
escalation: {
  device: { steps: ['wait 30s', 'challenge', 'block 1h', 'ban 30d'] },
},
```

Choose any steps in any order. The last one repeats. Blocks and bans apply across every strategy; a wait or a challenge applies to this one.

## What adds a strike

- A full limit with `onHit: 'escalate'`. It can count requests, different subjects, or failures, including the ones you [report](guides/protect-a-login-or-lookup.md#slow-down-one-source).
- Using up every try on a challenge.
- Ignoring a challenge 50 times in an hour. Change it with `persist`, or `{ max, window }`.

## What jumps ahead

Ignoring a wait or a challenge 20 times in a minute goes straight to the first block or ban. Change it with `burst`, in the same way.

## What never counts

- Waiting.
- Letting a code run out. The next request sends another.

An unanswered challenge step clears after a day, or after `forgetAfter`, and the strikes clear with it. Passing the challenge clears it at once and opens the limits again, but the strikes stay.

## What is protected

Protection belongs to the subject, not to one action. While it lasts, every action on that subject asks for a challenge, if its strategy has one. An action with no `challenge` has no way to ask, so it carries on as before, in `request` and in `redeem`.

## Sharing strikes

By default, each strategy keeps its own strikes. Set `shared: true` to carry them between strategies. That suits a device.

## Gentler for IPs

Many people share an IP, and addresses move between owners. End an IP's ladder with a block, not a ban, and do not share its strikes.

## Codes are shared out

A subject has a set number of challenges per hour. They are divided so that no single source uses them all:

- One device, or one address, gets only part of them. The default is half, rounded up.
- A device or address that has passed a challenge for this subject before has a share of its own, outside that total. This is remembered for 90 days.
- A challenge that reached nobody counts for nothing.

Sources that have not passed before share the total. When it is used up, a new device waits for the window to pass, and a known one uses its own share. `issues.max` sets the total. A higher number allows more challenges, and with them more answers.

Watch `issue_limit`. With a `signal`, one source used its share. Without one, the total for the subject was reached.
