import { METRICS } from '../ports/metrics.js';
import type { Labels, MetricsPort } from '../ports/metrics.js';

interface Config<R> {
  name: string;
  help: string;
  labelNames: string[];
  registers?: R[];
}

/* eslint-disable no-restricted-syntax -- the shapes in this file are prom-client's */
/** The part of the prom-client package this adapter uses. */
export interface PromClientLike<R> {
  Counter: new (config: Config<R>) => { inc(labels: Labels, value?: number): void };
  Histogram: new (config: Config<R> & { buckets?: number[] }) => {
    observe(labels: Labels, value: number): void;
  };
}

/** Names become `guard_decisions_total`, `guard_duration_seconds` and so on. */
export function prometheusMetrics<R>({
  client,
  registry,
}: {
  readonly client: PromClientLike<R>;
  readonly registry?: R;
}): MetricsPort {
  const counters = new Map<string, { inc(labels: Labels): void }>();
  const histograms = new Map<string, { observe(labels: Labels, value: number): void }>();
  for (const m of Object.values(METRICS)) {
    const config = (suffix: string): Config<R> => ({
      name: `${m.name.replaceAll('.', '_')}_${suffix}`,
      help: m.description,
      labelNames: [...m.labels],
      ...(registry === undefined ? {} : { registers: [registry] }),
    });
    if (m.kind === 'counter') counters.set(m.name, new client.Counter(config('total')));
    else
      histograms.set(
        m.name,
        new client.Histogram({ ...config('seconds'), buckets: [...m.buckets] }),
      );
  }
  return {
    count: ({ metric, labels }) => counters.get(metric.name)?.inc(labels),
    observe: ({ metric, value, labels }) => histograms.get(metric.name)?.observe(labels, value),
  };
}
