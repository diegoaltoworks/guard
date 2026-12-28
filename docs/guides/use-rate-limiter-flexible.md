# Use rate-limiter-flexible

[rate-limiter-flexible](https://github.com/animir/node-rate-limiter-flexible) is mature, fast and supports more stores. If all you need is "N attempts per key, then block", use it and skip this package.

`@diegoaltoworks/guard` answers a different question. A rate limiter answers _"has this key done too much?"_ This answers _"may this caller do this, right now, and if not, what would change that?"_

## What is different

|                           | rate-limiter-flexible                                      | guard                                                                                                  |
| ------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Result                    | Allowed, or rejected with a wait time                      | Allowed or not, with a challenge or a wait time                                                        |
| Challenges                | No                                                         | A port to issue and verify, with expiry, tries and issue limits                                        |
| One-time grants           | No                                                         | Tied to one challenge, one subject and one exact action, redeemed once                                 |
| What it counts            | Points per key                                             | Attempts, or **different subjects** per key                                                            |
| Window                    | Fixed, starting at the first request                       | Rolling                                                                                                |
| Escalation                | A block duration; you write anything more                  | A ladder: `wait`, `challenge`, `block`, `ban`                                                          |
| Many sources, one subject | You design it                                              | `protect` asks for a challenge, and the owner keeps access                                             |
| Block across actions      | You share the key yourself                                 | Built in: one block or ban stops every strategy                                                        |
| Metrics                   | You add them                                               | Every gate and outcome, by action                                                                      |
| Identifiers in the store  | As you pass them                                           | Hashed with your secret                                                                                |
| Stores                    | Redis, Valkey, Postgres, MySQL, MongoDB, DynamoDB and more | Memory, Redis, Postgres, MySQL, MongoDB, DynamoDB and SQLite, or any limiter above through the adapter |
| Cost per attempt          | One counter                                                | One entry per attempt in the window                                                                    |
| Maturity                  | Widely used                                                | No track record yet                                                                                    |

Two of these matter most:

- **Counting different subjects.** Opening 30 different orders and refreshing one order 30 times are different things. Guard counts them separately.
- **Rolling windows.** A limit holds for any period of that length, not only from the start of a fixed window.

A rolling window stores up to `max` entries per key, so avoid very large limits.

## Using both

They work together. Let rate-limiter-flexible do the high-volume counting, and keep the rest here.

![For each request, the guard asks rate-limiter-flexible to count one for the ip, and checks its own limits too.](../../assets/diagrams/png/overview-limiter.png)

```ts
import { RateLimiterRedis } from 'rate-limiter-flexible';
import { fromRateLimiterFlexible } from '@diegoaltoworks/guard/rate-limiter-flexible';

const perIp = new RateLimiterRedis({
  storeClient: redis,
  keyPrefix: 'ip',
  points: 300,
  duration: 60,
});

const strategies = {
  lookup: {
    level: 'open',
    limits: [
      { per: 'ip', limiter: fromRateLimiterFlexible({ limiter: perIp }) },
      { per: 'device', count: 'distinct', max: 5, window: '1h', onHit: 'escalate' },
    ],
    escalation: { device: { steps: ['wait 30s', 'block 1h', 'ban'] } },
  },
};
```

`RateLimiterUnion` is not supported: list several limits instead.

A source that must pass a challenge counts towards shared limits only when it passes. The guard notes that it has counted, so the limiter is asked once for each challenge, even if the answer is sent again. If a server stops between the two, or can't reach storage for a few seconds, that challenge can count twice. The guard's own limits don't have this gap.

It knows a limiter by its class, `keyPrefix`, `points`, `duration` and `blockDuration`. If your live rules change one of these, the new limiter is asked, even for a challenge that is already open. Give each limiter a `keyPrefix` of its own.

For a limiter port that you write, set `id` to say what it counts and how much it allows. Change it when either changes. Without an `id`, or a name in `limiters`, each server knows only its own limiter objects, so an answer that is sent again to another server can count again.
