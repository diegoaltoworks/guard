import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';
import { pino } from 'pino';
import * as prom from 'prom-client';
import { memoryStorage } from '../src/adapters/memory.js';
import { fromPino, fromWinston, jsonLogger } from '../src/adapters/loggers.js';
import { localIssuer } from '../src/adapters/local-issuer.js';
import { openTelemetryMetrics } from '../src/adapters/opentelemetry.js';
import { prometheusMetrics } from '../src/adapters/prometheus.js';
import { createGuard } from '../src/index.js';
import { visitors } from './visitors.js';
import type { GuardEvent } from '../src/index.js';

const secret = 'test-secret-test-secret-test-secret';
const who = {
  signals: { ip: '203.0.113.9' },
  resource: 'order',
  subject: 'N123',
  metadata: { iban: 'GB29-secret' },
  correlationId: 'trace-1',
};

interface Line {
  level: string;
  message?: string;
  msg?: string;
  step?: string;
  correlationId?: string;
  error?: { message: string };
}
const parse = (l: string) => JSON.parse(l) as Line;

function make(extra: object = {}, send?: () => Promise<boolean>) {
  const events: GuardEvent[] = [];
  let code = '';
  const guard = visitors(
    createGuard({
      storage: memoryStorage(),
      secret,
      strategies: {
        open: {
          level: 'open',
          limits: [{ per: 'ip', max: 2, window: '1m', onHit: 'escalate' }],
          escalation: { ip: { steps: ['wait 30s', 'block 1h'] } },
        },
        sensitive: {
          level: 'sensitive',
          limits: [{ per: 'ip', max: 50, window: '1m' }],
          challenge: {
            by: localIssuer({
              secret,
              send:
                send ??
                (async (m) => {
                  code = m.code;
                  return true;
                }),
            }),
          },
        },
      },
      onEvent: ({ event }) => void events.push(event),
      ...extra,
    }),
  );
  const seen = () =>
    events.splice(0).map((e) => [e.step ?? 'FINAL', e.outcome, e.detail].filter(Boolean).join(':'));
  return { guard, events, seen, code: () => code };
}

describe('events', () => {
  it('emits every gate, then exactly one final outcome', async () => {
    const { guard, seen, code } = make();
    const c = { ...who, action: 'sensitive' as const, correlationId: 'trace-1' };
    await guard.request(c);
    const first = seen();
    assert.deepEqual(first.slice(-3), [
      'issue:challenged:challenge_issued',
      'challenge:challenged:challenge_issued',
      'FINAL:challenged:challenge_issued',
    ]);
    assert.deepEqual(first.slice(0, -3).sort(), [
      'grant:skipped:no_grant',
      'signal:passed',
      'signal:passed',
      'signal:passed',
    ]);
    await guard.request(c);
    assert.equal(seen().at(-1), 'FINAL:challenged:challenge_pending');
    await guard.respond({ ...c, answer: 'nope' });
    assert.deepEqual(seen(), [
      'signal:passed',
      'signal:passed',
      'signal:passed',
      'verify:failed:answer_wrong',
      'FINAL:failed:answer_wrong',
    ]);
    await guard.respond({ ...c, answer: code() });
    assert.equal(seen().at(-1), 'FINAL:allowed:answer_correct');
    await guard.request(c);
    const last = seen();
    assert.ok(last.includes('grant:passed:grant_active'));
    assert.equal(last.at(-1), 'FINAL:allowed');
  });

  it('separates limited, blocked and banned, and names the subject', async () => {
    const { guard, events } = make();
    const c = { ...who, action: 'open' as const };
    for (let i = 0; i < 4; i++) await guard.request(c);
    await guard.block({ signal: 'ip', value: who.signals.ip, duration: '1h' });
    await guard.request(c);
    await guard.ban({ signal: 'ip', value: who.signals.ip });
    await guard.request(c);
    const finals = events.filter((e) => !e.step);
    assert.deepEqual(
      finals.map((e) => [e.call, e.outcome, e.detail, e.signal]),
      [
        ['request', 'allowed', undefined, undefined],
        ['request', 'allowed', undefined, undefined],
        ['request', 'limited', 'wait_started', 'ip'],
        ['request', 'limited', 'wait_active', 'ip'],
        ['block', 'done', undefined, 'ip'],
        ['request', 'blocked', 'block_active', 'ip'],
        ['ban', 'done', undefined, 'ip'],
        ['request', 'banned', 'ban_active', 'ip'],
      ],
    );
    assert.equal(finals[0]!.action, 'open');
  });

  it('never carries identifiers or codes', async () => {
    const { guard, events, code } = make();
    const c = { ...who, action: 'sensitive' as const };
    const id = (await guard.request(c)).challenge?.id;
    await guard.respond({ ...c, answer: code() });
    assert.ok(id);
    const text = JSON.stringify(events);
    for (const s of ['203.0.113.9', 'N123', 'GB29-secret', id, code()])
      assert.ok(!text.includes(s), s);
    assert.ok(events.every((e) => e.correlationId === 'trace-1' && e.durationMs >= 0));
  });

  it('reports failed sends as errors', async () => {
    const { guard, seen } = make({}, async () => {
      throw new Error('smtp');
    });
    await guard.request({ ...who, action: 'sensitive' });
    assert.deepEqual(seen().slice(-3), [
      'issue:error:issue_error',
      'challenge:error:issue_error',
      'FINAL:error:issue_error',
    ]);
  });

  it('a broken sink changes nothing and does not stop the others', async () => {
    let calls = 0;
    const { guard } = make({
      onEvent: [
        () => {
          throw new Error('x');
        },
        async () => {
          throw new Error('y');
        },
        () => void calls++,
      ],
    });
    assert.equal((await guard.request({ ...who, action: 'open' })).allowed, true);
    assert.equal(calls, 4);
  });
});

it('OpenTelemetry: counts decisions by action, call and outcome', async () => {
  const exporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
  const provider = new MeterProvider({
    readers: [new PeriodicExportingMetricReader({ exporter, exportIntervalMillis: 60_000 })],
  });
  const { guard } = make({ metrics: openTelemetryMetrics({ meter: provider.getMeter('test') }) });
  for (let i = 0; i < 5; i++) await guard.request({ ...who, action: 'open' });
  await provider.forceFlush();
  const metrics = exporter.getMetrics().at(-1)!.scopeMetrics[0]!.metrics;
  const named = (n: string) => metrics.find((m) => m.descriptor.name === n)!.dataPoints;
  const counts = Object.fromEntries(
    named('guard.decisions').map((p) => [
      [p.attributes['outcome'], p.attributes['detail'] ?? '-'].map(String).join('/'),
      p.value,
    ]),
  );
  assert.deepEqual(counts, { 'allowed/-': 2, 'limited/wait_started': 1, 'limited/wait_active': 2 });
  for (const m of metrics)
    for (const p of m.dataPoints) {
      assert.equal(p.attributes.action, 'open');
      assert.equal(p.attributes.correlationId, undefined);
      assert.equal(
        p.attributes.resource,
        m.descriptor.name.endsWith('duration') ? undefined : 'order',
      );
    }
  assert.ok(named('guard.duration').length && named('guard.step.duration').length);
  await provider.shutdown();
});

it('Prometheus: the same numbers through a different adapter', async () => {
  const registry = new prom.Registry();
  const { guard, code } = make({ metrics: prometheusMetrics({ client: prom, registry }) });
  for (let i = 0; i < 5; i++) await guard.request({ ...who, action: 'open' });
  const c = { ...who, action: 'sensitive' as const };
  await guard.request(c);
  await guard.respond({ ...c, answer: code() });
  await guard.ban({ signal: 'ip', value: 'x' });
  const decisions = await registry.getSingleMetric('guard_decisions_total')!.get();
  const of = (action: string, detail?: string) =>
    decisions.values.find((v) => v.labels.action === action && v.labels.detail === detail)?.value;
  assert.equal(of('open'), 2);
  assert.equal(of('open', 'wait_active'), 2);
  assert.match(await registry.metrics(), /guard_step_duration_seconds_bucket/);
});

describe('loggers', () => {
  it('json: one line per outcome, with levels, and no identifiers', async () => {
    const lines: string[] = [];
    const { guard } = make({ logger: jsonLogger({ write: ({ line }) => void lines.push(line) }) });
    const c = { ...who, action: 'open' as const };
    await guard.request(c);
    await guard.block({ signal: 'ip', value: who.signals.ip, duration: '1h' });
    await guard.request(c);
    const logs = lines.map(parse);
    assert.deepEqual(
      logs.map((l) => [l.level, l.message]),
      [
        ['info', 'guard open request allowed'],
        ['info', 'guard admin block done'],
        ['warn', 'guard open request blocked'],
      ],
    );
    assert.equal(logs[0]!.correlationId, 'trace-1');
    assert.ok(!lines.join().includes(who.signals.ip));
  });

  it('json: debug adds each gate, and errors keep their message', async () => {
    const lines: string[] = [];
    const logger = jsonLogger({ level: 'debug', write: ({ line }) => void lines.push(line) });
    const { guard } = make({ logger }, async () => {
      throw new Error('smtp down');
    });
    await guard.request({ ...who, action: 'sensitive' });
    const logs = lines.map(parse);
    assert.ok(logs.some((l) => l.level === 'debug' && l.step === 'grant'));
    assert.deepEqual([logs.at(-1)!.level, logs.at(-1)!.error?.message], ['error', 'smtp down']);
  });

  it('pino and winston shapes', async () => {
    const out: string[] = [];
    const viaPino = make({
      logger: fromPino({
        logger: pino({ level: 'info' }, { write: (l: string) => void out.push(l) }),
      }),
    });
    await viaPino.guard.request({ ...who, action: 'open' });
    assert.equal(out.length, 1);
    assert.equal(parse(out[0]!).msg, 'guard open request allowed');
    const calls: unknown[][] = [];
    const viaWinston = make({
      logger: fromWinston({ logger: { log: (...a) => void calls.push(a) } }),
    });
    await viaWinston.guard.request({ ...who, action: 'open' });
    assert.deepEqual(calls.at(-1)!.slice(0, 2), ['info', 'guard open request allowed']);
  });

  it('a broken logger or metrics adapter changes nothing', async () => {
    const boom = () => {
      throw new Error('x');
    };
    const { guard, events } = make({
      logger: { log: boom },
      metrics: { count: boom, observe: boom },
    });
    assert.equal((await guard.request({ ...who, action: 'open' })).allowed, true);
    assert.ok(events.length > 0);
  });
});
