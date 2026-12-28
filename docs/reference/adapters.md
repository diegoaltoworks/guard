# Adapters

The core only makes decisions. Everything else is a **port** that you plug an **adapter** into. Only storage is always required.

![The core connects to eight ports: strategies, storage, challenge, limiter, metrics, logger, events and bans.](../../assets/diagrams/png/overview-ports.png)

## Imports

| Import                                        | Gives you                                                 |
| --------------------------------------------- | --------------------------------------------------------- |
| `@diegoaltoworks/guard`                       | `createGuard`, and all the types                          |
| `@diegoaltoworks/guard/flags`                 | `openFeatureStrategies`, `flaggedStrategies`              |
| `@diegoaltoworks/guard/memory`                | `memoryStorage`, `memoryChallenge`                        |
| `@diegoaltoworks/guard/redis`                 | `redisStorage`, `fromIoredis`, `fromNodeRedis`            |
| `@diegoaltoworks/guard/postgres`              | `postgresStorage`                                         |
| `@diegoaltoworks/guard/mysql`                 | `mysqlStorage`                                            |
| `@diegoaltoworks/guard/mongodb`               | `mongoStorage`                                            |
| `@diegoaltoworks/guard/dynamodb`              | `dynamoStorage`                                           |
| `@diegoaltoworks/guard/sqlite`                | `sqliteStorage`                                           |
| `@diegoaltoworks/guard/storage`               | `storageFrom`, `byVersion`, to write your own             |
| `@diegoaltoworks/guard/local-issuer`          | `localIssuer`                                             |
| `@diegoaltoworks/guard/stored-code`           | `storedCode`                                              |
| `@diegoaltoworks/guard/remote-issuer`         | `remoteIssuer`                                            |
| `@diegoaltoworks/guard/guard-service`         | `guardService`, `appsByToken`, to put a guard behind HTTP |
| `@diegoaltoworks/guard/remote-guard`          | `remoteGuard`, to call it, and `HttpError`                |
| `@diegoaltoworks/guard/rate-limiter-flexible` | `fromRateLimiterFlexible`                                 |
| `@diegoaltoworks/guard/opentelemetry`         | `openTelemetryMetrics`                                    |
| `@diegoaltoworks/guard/prometheus`            | `prometheusMetrics`                                       |
| `@diegoaltoworks/guard/loggers`               | `jsonLogger`, `fromPino`, `fromWinston`                   |
| `@diegoaltoworks/guard/testing`               | `storageContract`                                         |

Most have a page of their own: [Storage](storage.md), [Guard service](guard-service.md), [Challenges](challenges.md) and [Metrics, logs and events](metrics.md).

## Strategies

Supplies the rules live. See [Change rules live](../guides/change-rules-live.md).

```ts
const strategies: StrategiesPort<'changeEmail'> = {
  defaults: { changeEmail },
  get: ({ intent }) => rules.current(intent.action),
};
```

It is asked on every call, so answer from memory. If it throws or sends something invalid, the last good strategy stays in force.

`get` receives `{ intent, signals }`. If it answers differently for different callers or intents, set `varies: true`. After a failure the guard then goes straight to `defaults`, so rules meant for one person never reach another. `openFeatureStrategies` sets it.

## Limiter

Hands plain counting to another library. See [rate-limiter-flexible](../guides/use-rate-limiter-flexible.md#using-both).

```ts
const perIp: LimiterPort = {
  id: 'ip, 300 a minute',
  count: async ({ key }) => ({ ok: true, retryMs: 0 }), // count one, in one atomic step
};
```

Set `id` to what it counts and how much it allows, and change it when either changes. It lets any server know that a challenge has been counted. Without one, or a name in `limiters`, an answer sent again to another server can count twice.

## Bans

Redis can lose its data. Keep lasting bans in your database, and pass a check as `isBanned: ({ signal, value }) => ...`.
