import type { ActionName, From, LiveStrategy } from '../core/types.js';
import { isKeyOf, isRecord } from '../shared/typed.js';
import type { StrategiesPort } from '../ports/strategies.js';

export interface FlaggedOptions<A extends ActionName> {
  readonly defaults: { readonly [K in A]: LiveStrategy<K> };
  /** Returns the fields to replace, as JSON, or nothing. */
  readonly read: (from: From<A>) => unknown;
  /** Set this if `read` answers differently for different intents. */
  readonly varies?: boolean;
}

/**
 * Defaults in code, changed by a flag. Each field replaces the default whole: `limits`
 * replaces every limit.
 */
export function flaggedStrategies<A extends ActionName>({
  defaults,
  read,
  varies = false,
}: FlaggedOptions<A>): StrategiesPort<A> {
  return {
    defaults,
    varies,
    async get({ intent, signals }) {
      const action: string = intent.action;
      if (!isKeyOf(defaults, action)) throw new Error(`Unknown action "${intent.action}"`);
      const base = defaults[action];
      const override = await read({ intent, signals });
      if (override === undefined || override === null) return base;
      if (!isRecord(override)) {
        throw new Error(`The flag for action "${intent.action}" must be an object`);
      }
      // A flag can hold anything. The guard checks every field before it uses the answer.
      return { ...base, ...override };
    },
  };
}

/** The part of an OpenFeature client this adapter uses. Most flag services have a provider for it. */
export interface OpenFeatureLike {
  // eslint-disable-next-line no-restricted-syntax -- somebody else's
  getObjectValue(key: string, fallback: object, context?: object): Promise<unknown>;
}

/** Reads the flag `<prefix>.<action>`. Targets by device, for gradual rollouts, and can also match on resource, client and channel. */
export function openFeatureStrategies<A extends ActionName>({
  defaults,
  client,
  prefix = 'guard',
}: {
  readonly defaults: { readonly [K in A]: LiveStrategy<K> };
  readonly client: OpenFeatureLike;
  readonly prefix?: string;
}): StrategiesPort<A> {
  return flaggedStrategies({
    defaults,
    varies: true,
    read: ({ intent: { action, resource }, signals }) =>
      client.getObjectValue(
        `${prefix}.${action}`,
        {},
        {
          ...(signals.device && { targetingKey: signals.device }),
          action,
          resource,
          ...(signals.client && { client: signals.client }),
          ...(signals.channel && { channel: signals.channel }),
        },
      ),
  });
}
