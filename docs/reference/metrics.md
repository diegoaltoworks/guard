# Metrics, logs and events

Three ports, all optional and independent:

| Option    | Port                              | Included adapters                                                         |
| --------- | --------------------------------- | ------------------------------------------------------------------------- |
| `metrics` | `MetricsPort`: `count`, `observe` | `@diegoaltoworks/guard/opentelemetry`, `@diegoaltoworks/guard/prometheus` |
| `logger`  | `LoggerPort`: `log`               | `@diegoaltoworks/guard/loggers`: `jsonLogger`, `fromPino`, `fromWinston`  |
| `onEvent` | `EventsPort`                      | yours, for alerts or anything else                                        |

```ts
createGuard({
  // ...
  metrics: openTelemetryMetrics({ meter: metrics.getMeter('guard') }), // or prometheusMetrics({ client: promClient })
  logger: fromPino({ logger }),
  onEvent: ({ event }) => {
    if (event.detail === 'ban_started') pageSomeone(event);
  },
});

await guard.request({
  intent: { resource: 'order', subject: 'A-1001', action: 'lookup' },
  signals,
});
```

If any of them throws, the guard's decision is unaffected.

`action` and `resource` are the main labels. Use fixed names for both: a name built from user input or ids would create endless metric series. The subject and the metadata are never labels.

## Metrics

| Metric                | Type               | Labels                                                                 |
| --------------------- | ------------------ | ---------------------------------------------------------------------- |
| `guard.decisions`     | counter            | `action` `resource` `call` `mode` `outcome` `detail` `signal` `status` |
| `guard.steps`         | counter            | the same without `status`, plus `step`                                 |
| `guard.duration`      | histogram, seconds | `action` `call` `outcome`                                              |
| `guard.step.duration` | histogram, seconds | `action` `call` `outcome` `step`                                       |

**Count calls with `decisions`.** Each call adds exactly one. `steps` adds one for every gate reached, so summing it counts a call several times.

Prometheus names use underscores and a suffix: `guard_decisions_total`, `guard_duration_seconds`.

For your own metrics adapter, `METRICS` lists every name, unit and label, so you can register them up front.

## Log levels

| Level   | What                                                                                  |
| ------- | ------------------------------------------------------------------------------------- |
| `error` | Something the guard depends on broke                                                  |
| `warn`  | Blocks, bans, bursts, protection starting, and a failure after the answer was settled |
| `info`  | Every other final outcome                                                             |
| `debug` | Each gate                                                                             |

## Calls

`request`, `respond`, `redeem`, `report_failure`, `ban`, `unban`, `block`, `unblock`. The last four use the action `admin`.

## Outcomes and details

| Outcome      | Details                                                                                                              | Meaning                              |
| ------------ | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `allowed`    | `answer_correct`, `grant_redeemed`, `grant_not_needed`, `mode_off`, `mode_observe`                                   | Let through                          |
| `passed`     | `grant_active`, `grant_issued`, `protected`                                                                          | One gate cleared. Steps only         |
| `done`       | `failure_recorded`, `protect_started`                                                                                | A ban, block or failure was recorded |
| `challenged` | `challenge_started`, `challenge_active`, `challenge_issued`, `challenge_pending`, `decoy_issued`                     | Must pass a challenge                |
| `limited`    | `window_full`, `external_limit`, `wait_started`, `wait_active`, `issue_limit`                                        | Slowed                               |
| `blocked`    | `block_started`, `block_active`, `burst`, `mode_closed`                                                              | Stopped until the block ends         |
| `banned`     | `ban_started`, `ban_active`, `burst`                                                                                 | Stopped until unbanned               |
| `failed`     | `answer_wrong`, `answer_exhausted`, `answer_missing`, `intent_changed`, `no_recipient`, `no_grant`, `signal_missing` | Did not verify                       |
| `skipped`    | `no_grant`                                                                                                           | Did not apply. Steps only            |
| `error`      | `storage_error`, `timeout`, `issue_error`, `verify_error`, `strategy_error`                                          | Something you depend on broke        |

`storage_error` covers your storage, your limiter and `isBanned`. With `onStorageError: 'allowed'`, the outcome is `error` and the status is `allowed`: those calls were let through unchecked.

`timeout` means the guard's own `timeoutMs` ran out. Gates that were still at work can report after the final event. If it ran out while the rules were loading, the detail is `strategy_error`.

Discreet challenges are issued in the background, so a failure there appears only on the `issue` step.

When `mode` is `observe`, `outcome` is what would have happened and `status` is what did.

## Worth alerting on

- Any `mode` other than `enforce`, for longer than you planned
- `strategy_error`: the flag service is down, or an invalid strategy was published
- `error` above zero, and above all `error` with status `allowed`
- `ban_started` and `burst`: look at these first
- `block_started` rising: more sources are over their limits, or a limit is too tight
- `protect_started`: a subject, or an action as a whole, reached its failure limit
- `issue_limit` with no `signal`: the codes for a subject are used up, by many sources at once
- `decoy_issued` rising: callers with wrong details are being challenged
- `challenge_issued` rising while `answer_correct` does not: challenges are going unanswered
- `redeem` failing with `no_grant`: a repeat, or a service called without a grant
- `signal_missing` above zero: these callers are refused. A server that forgot a signal, or a misspelt `per` in a flag
- `allowed` far above normal for one action: more use than expected, with every source within its limits

## Steps

`strategy` (only when loading one failed), `signal` (bans, blocks, penalties and counting, one per signal), `limiter` (one per external limit), `grant`, `challenge`, `issue`, `verify`, `failure`, `strike`.

## Privacy

Events hold signal _names_ such as `ip`, never values, subjects, metadata, ids or codes. Two fields need care: `error` comes from your own code and may hold anything, and `correlationId` is whatever you pass. Neither becomes a metric label, but both are logged.
