/** METRICS PORT: records numbers. Must not throw or block; if it throws, the guard carries on. */
export interface MetricsPort {
  count(what: { readonly metric: CounterMetric; readonly labels: Labels }): void;
  /** `value` is in the metric's unit. */
  observe(what: {
    readonly metric: HistogramMetric;
    readonly value: number;
    readonly labels: Labels;
  }): void;
}

export type LabelName =
  'action' | 'resource' | 'call' | 'mode' | 'outcome' | 'detail' | 'signal' | 'status' | 'step';
export type Labels = { readonly [L in LabelName]?: string };

interface AnyMetric {
  readonly name: `guard.${string}`;
  readonly description: string;
  readonly unit: string;
  /** Every label this metric can carry. Values come from fixed lists or your own config. */
  readonly labels: readonly LabelName[];
}
export interface CounterMetric extends AnyMetric {
  readonly kind: 'counter';
}
export interface HistogramMetric extends AnyMetric {
  readonly kind: 'histogram';
  /** Suggested boundaries. */
  readonly buckets: readonly number[];
}
export type Metric = CounterMetric | HistogramMetric;

const buckets = [
  0.0005, 0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5,
] as const;

/** Everything the guard records, so adapters can register it up front. */
export const METRICS = {
  decisions: {
    name: 'guard.decisions',
    kind: 'counter',
    unit: '{decision}',
    description: 'Final outcomes, one per guard call',
    labels: ['action', 'resource', 'call', 'mode', 'outcome', 'detail', 'signal', 'status'],
  },
  steps: {
    name: 'guard.steps',
    kind: 'counter',
    unit: '{step}',
    description: 'Outcomes of each gate reached',
    labels: ['action', 'resource', 'call', 'mode', 'outcome', 'detail', 'signal', 'step'],
  },
  duration: {
    name: 'guard.duration',
    kind: 'histogram',
    unit: 's',
    buckets,
    description: 'Time per guard call',
    labels: ['action', 'call', 'outcome'],
  },
  stepDuration: {
    name: 'guard.step.duration',
    kind: 'histogram',
    unit: 's',
    buckets,
    description: 'Time per gate',
    labels: ['action', 'call', 'outcome', 'step'],
  },
} as const satisfies Readonly<Record<string, Metric>>;
