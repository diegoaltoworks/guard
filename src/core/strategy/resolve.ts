import type { From, StrategySource } from '../types.js';
import { isFunction, isList, isPromise, isRecord, oneOf } from '../../shared/typed.js';

/** A port is an object with methods of its own, so it is left alone. */
const isPortField = (key: string, v: unknown) =>
  (key === 'by' || key === 'limiter') && isRecord(v) && !isPromise(v);

/** Whether anything in it must be worked out for each intent. */
export function isLive(value: unknown, key = ''): boolean {
  if (typeof value === 'function') return true;
  if (isPromise(value)) {
    // It is awaited later, when a failure is reported. Until then it must not crash the process.
    value.catch(() => undefined);
    return true;
  }
  if (typeof value !== 'object' || value === null || isPortField(key, value)) return false;
  // Not `some`: every promise needs its handler.
  return Object.entries(value).filter(([k, v]) => isLive(v, k)).length > 0;
}

/** Follows functions and promises until there is a value. */
async function resolveValue(value: unknown, c: From): Promise<unknown> {
  while (isFunction(value) || isPromise(value)) value = isFunction(value) ? value(c) : await value;
  return value;
}

async function resolveFields(source: unknown, c: From, key = ''): Promise<unknown> {
  const value = await resolveValue(source, c);
  if (!isLive(value, key)) return value;
  if (isList(value)) return Promise.all(value.map((v) => resolveFields(v, c)));
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    await Promise.all(
      Object.entries(value).map(async ([k, v]) => [k, await resolveFields(v, c, k)] as const),
    ),
  );
}

const isShut = oneOf('off', 'closed');
/** `shut` when the mode needs nothing else. Otherwise `value`, which nobody has checked yet. */
export type Resolved =
  { readonly shut: 'off' | 'closed' } | { readonly shut?: undefined; readonly value: unknown };

/**
 * Works out the strategy for one intent. Fields are worked out side by side, except `mode`,
 * which goes first, so an action can be closed even while the lookups behind its other
 * fields are failing.
 */
export async function resolveStrategy(
  source: StrategySource,
  c: From,
  closedEnds: boolean,
): Promise<Resolved> {
  const value = await resolveValue(source, c);
  if (!isRecord(value) || !isLive(value)) return { value };
  const mode = await resolveFields(value['mode'], c);
  if (isShut(mode) && (mode === 'off' || closedEnds)) return { shut: mode };
  return { value: await resolveFields({ ...value, mode }, c) };
}
