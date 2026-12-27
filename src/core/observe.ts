import type { EventsPort, GuardEvent } from '../ports/events.js';
import type { LoggerPort, LogLevel } from '../ports/logger.js';
import { METRICS } from '../ports/metrics.js';
import type { Labels, MetricsPort } from '../ports/metrics.js';

/** Calls something that only reports. If it fails, nothing else may change. */
export function quietly(report: () => unknown): void {
  try {
    Promise.resolve(report()).catch(() => {});
  } catch {
    /* ignored */
  }
}

export function toMetrics(metrics: MetricsPort): EventsPort {
  return ({ event: e }) => {
    const seconds = e.durationMs / 1000;
    const base: Labels = { action: e.action, call: e.call, outcome: e.outcome };
    const full: Labels = {
      ...base,
      mode: e.mode,
      ...(e.resource && { resource: e.resource }),
      ...(e.detail && { detail: e.detail }),
      ...(e.signal && { signal: e.signal }),
      ...(e.status && { status: e.status }),
    };
    if (e.step) {
      metrics.count({ metric: METRICS.steps, labels: { ...full, step: e.step } });
      metrics.observe({
        metric: METRICS.stepDuration,
        value: seconds,
        labels: { ...base, step: e.step },
      });
    } else {
      metrics.count({ metric: METRICS.decisions, labels: full });
      metrics.observe({ metric: METRICS.duration, value: seconds, labels: base });
    }
  };
}

export function toLogs(logger: LoggerPort): EventsPort {
  return ({ event: e }) => {
    const { durationMs, ...rest } = e;
    const message = ['guard', e.action, e.call, e.step, e.outcome].filter(Boolean).join(' ');
    logger.log({
      level: levelOf(e),
      message,
      fields: { ...rest, durationMs: Math.round(durationMs * 1000) / 1000 },
    });
  };
}

function levelOf(e: GuardEvent): LogLevel {
  if (e.outcome === 'error') return 'error';
  if (e.step) return 'debug';
  const serious =
    e.outcome === 'blocked' || e.outcome === 'banned' || e.detail === 'protect_started';
  return serious ? 'warn' : 'info';
}
