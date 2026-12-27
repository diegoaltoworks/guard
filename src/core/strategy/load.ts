/** Finds the strategy for a call, whether it is fixed, worked out for each intent, or from a port. */
import type { StrategiesPort } from '../../ports/strategies.js';
import type { From, GuardOptions, Strategy, StrategySource } from '../types.js';
import { checkStrategy } from './check.js';
import type { NamedPorts } from './named-ports.js';
import { isLive, resolveStrategy } from './resolve.js';

/**
 * `strategy` to go by, or `shut` when the mode alone decides. After a failure there is an `error`,
 * and no strategy if there was nothing to fall back on.
 */
export interface Loaded {
  readonly strategy?: Strategy;
  readonly shut?: 'off' | 'closed';
  readonly error?: unknown;
}

export interface LoadRequest {
  readonly from: From;
  /** Whether a mode of `closed` ends the call before the other fields are worked out. */
  readonly closedEnds: boolean;
}

export interface StrategyLoader {
  /** False only if it is certain that there is no such action. */
  readonly mayHave: (action: string) => boolean;
  readonly load: (request: LoadRequest) => Promise<Loaded>;
}

type Sources = GuardOptions['strategies'] | StrategiesPort;
const isStrategiesPort = (s: Sources): s is StrategiesPort => typeof s['get'] === 'function';

export function createStrategyLoader(sources: Sources, ports: NamedPorts): StrategyLoader {
  const port = isStrategiesPort(sources) ? sources : undefined;
  const inCode = isStrategiesPort(sources) ? (sources.defaults ?? {}) : sources;
  const fixed = new Map<string, StrategySource>(Object.entries(inCode));
  const plain = checkPlain(fixed, ports);
  /** The last good strategy from the port, by action. */
  const lastGood = new Map<string, StrategySource>();
  /** Live strategies that have been checked, by the object they came as. */
  const checked = new WeakMap<object, Strategy>();

  async function resolve(source: StrategySource, { from, closedEnds }: LoadRequest) {
    const { shut, value } = {
      value: undefined,
      ...(await resolveStrategy(source, from, closedEnds)),
    };
    if (shut) return { shut };
    const known = typeof value === 'object' && value !== null ? checked.get(value) : undefined;
    if (known) return { strategy: known };
    checkStrategy(from.intent.action, value, ports, () => plain.values());
    checked.set(value, value);
    return { strategy: value };
  }

  async function loadLatest(request: LoadRequest): Promise<Loaded> {
    const { action } = request.from.intent;
    const source = port ? await port.get(request.from) : fixed.get(action);
    if (source === undefined) throw new Error(`No strategy for action "${action}"`);
    const loaded = await resolve(source, request);
    if (port && !port.varies) lastGood.set(action, source);
    return loaded;
  }

  async function fallBack(request: LoadRequest, error: unknown): Promise<Loaded> {
    const { action } = request.from.intent;
    for (const source of port ? [lastGood.get(action), fixed.get(action)] : []) {
      if (source === undefined) continue;
      try {
        return { ...(await resolve(source, request)), error };
      } catch {
        /* try the next one */
      }
    }
    return { error };
  }

  return {
    mayHave: (action) => port !== undefined || fixed.has(action),
    async load(request) {
      const strategy = port ? undefined : plain.get(request.from.intent.action);
      if (strategy) return { strategy };
      try {
        return await loadLatest(request);
      } catch (error) {
        return fallBack(request, error);
      }
    },
  };
}

/** The ones that are the same for every intent. Only these can be checked at startup. */
function checkPlain(fixed: ReadonlyMap<string, StrategySource>, ports: NamedPorts) {
  const plain = new Map<string, Strategy>();
  const sources = [...fixed].filter(([, source]) => !isLive(source));
  // Twice: the second time, each is also checked against the others.
  for (let round = 0; round < 2; round++) {
    for (const [action, source] of sources) {
      const strategy: unknown = source;
      checkStrategy(action, strategy, ports, () => plain.values());
      plain.set(action, strategy);
    }
  }
  return plain;
}
