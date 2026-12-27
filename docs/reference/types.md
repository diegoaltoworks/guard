# Types

If it compiles, the names are right, every strategy has the parts it needs, and every result is handled. Most of that works with no setup. One declaration does the rest.

## Set up TypeScript

The package is ES modules only. Set `moduleResolution` to `nodenext` or `bundler`: the older `node` setting can't find imports such as `@diegoaltoworks/guard/redis`. In a CommonJS project, use `await import('@diegoaltoworks/guard')`, or `require` on a version of Node that can load ES modules with it.

## Say what your system has

Put this in one file. Every name is then checked everywhere, and completed by your editor.

```ts
declare module '@diegoaltoworks/guard' {
  interface Actions {
    withdraw: { resource: 'account'; metadata: { amount: number } };
    lookup: { resource: 'order' };
  }
  interface Signals {
    partner?: string | undefined;
  }
  interface Challenges {
    emailCode: true;
    smsCode: true;
  }
  interface Limiters {
    global: true;
  }
}
```

| Declare      | You get                                                              |
| ------------ | -------------------------------------------------------------------- |
| `Actions`    | Only these actions. Each has exactly this resource and this metadata |
| `Signals`    | Your own signals, in `signals`, `per` and `escalation`               |
| `Challenges` | Only these names in `challenge.by`, and each must be supplied        |
| `Limiters`   | Only these names in `limiter`, and each must be supplied             |

Until you declare actions, challenges or limiters, any name is allowed. Metadata is then unknown JSON, so check a field before you use it. Signals are always checked. [examples/registry.ts](../../examples/registry.ts) is a complete one.

A strategy's functions then know the metadata of their own action:

```ts
withdraw: {
  level: 'sensitive',
  limits: [{ per: 'device', window: '1h', max: ({ intent }) => (intent.metadata.amount > 500 ? 1 : 5) }],
  challenge: { by: ({ intent }) => (intent.metadata.amount > 500 ? 'smsCode' : 'emailCode') },
}
```

## Write an intent

Give the variable a type. Without it, TypeScript reads `action` as any text at all.

```ts
const intent: Intent<'withdraw'> = {
  resource: 'account',
  subject: 'user-42',
  action: 'withdraw',
  metadata: { amount: 240 },
};
```

## Read a result

`Result` is one of four shapes. Check `allowed`, `challenge` or `retryAfter`, and the rest is known.

```ts
const result = await guard.request({ intent, signals });
if (result.challenge) return askForCode(result.challenge); // always has an id here
if (result.retryAfter !== undefined) return tryAgainIn(result.retryAfter); // always a number here
if (!result.allowed) return stop();
return done();
```

## What does not compile

| Mistake                                             | Why                                           |
| --------------------------------------------------- | --------------------------------------------- |
| `per: 'devise'`                                     | Not a signal                                  |
| `level: 'sensitive'` with no `challenge`            | It could never be allowed                     |
| `onStorageError: 'allowed'` on a sensitive strategy | It would let everyone in when storage is down |
| `limits: []` or `steps: []`                         | There must be at least one                    |
| `count: 'failures'` with no `onHit`                 | A failure limit must escalate or protect      |
| `count: 'distinct'` with `per: 'subject'`           | Always one                                    |
| `protectFor` without `onHit: 'protect'`             | It would do nothing                           |
| `window: '1 minute'`                                | Not a duration                                |
| A `Date` or `undefined` in `metadata`               | It cannot be hashed faithfully                |
| A result with both `challenge` and `retryAfter`     | There is one thing to do next, never two      |
| `run` with no `act`                                 | It would use up the grant for nothing         |

## What is checked when it runs

Types cannot see a flag, or plain JavaScript. The guard checks every strategy again, and a field it does not know is an error, so a misspelt rule is never silently absent. A fixed strategy is checked at startup. One from a flag or a function is checked on each call.

Two things are only checked then: `onHit: 'escalate'` needs an `escalation` for that signal, and a strategy that can ask for a challenge needs a `challenge`.

## Next

- [Configuration](configuration.md): every field.
- [Choose what to pass](../guides/choose-what-to-pass.md): metadata and signals.
