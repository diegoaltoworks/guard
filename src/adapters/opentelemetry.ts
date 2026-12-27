import { METRICS } from '../ports/metrics.js';
import type { Labels, MetricsPort } from '../ports/metrics.js';

/* eslint-disable no-restricted-syntax -- somebody else's */
/** The part of an OpenTelemetry Meter this adapter uses. */
export interface MeterLike {
  createCounter(
    name: string,
    options?: { description?: string; unit?: string },
  ): {
    add(value: number, attributes?: Labels): void;
  };
  createHistogram(
    name: string,
    options?: {
      description?: string;
      unit?: string;
      advice?: { explicitBucketBoundaries?: number[] };
    },
  ): { record(value: number, attributes?: Labels): void };
}

/* eslint-enable no-restricted-syntax */

export function openTelemetryMetrics({ meter }: { readonly meter: MeterLike }): MetricsPort {
  const counters = new Map<string, ReturnType<MeterLike['createCounter']>>();
  const histograms = new Map<string, ReturnType<MeterLike['createHistogram']>>();
  for (const m of Object.values(METRICS)) {
    const { name, description, unit } = m;
    if (m.kind === 'counter') counters.set(name, meter.createCounter(name, { description, unit }));
    else {
      const advice = { explicitBucketBoundaries: [...m.buckets] };
      histograms.set(name, meter.createHistogram(name, { description, unit, advice }));
    }
  }
  return {
    count: ({ metric, labels }) => counters.get(metric.name)?.add(1, labels),
    observe: ({ metric, value, labels }) => histograms.get(metric.name)?.record(value, labels),
  };
}
