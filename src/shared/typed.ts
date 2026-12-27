/** Narrowing from `unknown`. The only file with type assertions, so they can all be read together. */
import type { Guard } from '../core/types.js';

export const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export const isList = (v: unknown): v is readonly unknown[] => Array.isArray(v);

export const isPromise = (v: unknown): v is Promise<unknown> =>
  isRecord(v) && typeof v['then'] === 'function';

export const isFunction = (v: unknown): v is (...args: readonly unknown[]) => unknown =>
  typeof v === 'function';

/** Takes anything, because a variable that isn't set gives undefined. */
export const isSecret = (v: unknown): boolean => typeof v === 'string' && v.length >= 32;

/** A test for membership of a fixed list. */
export const oneOf =
  <const T extends string>(...allowed: readonly T[]) =>
  (v: unknown): v is T =>
    allowed.some((a) => a === v);

/** `Object.entries` with the keys' own type. Safe only for an object that has no other keys. */
export const entriesOf = <K extends string, V>(o: Readonly<Partial<Record<K, V>>>) =>
  Object.entries(o) as [K, V][];

/** An object with these methods, or undefined. */
export const withMethods = <T extends object>(
  v: unknown,
  ...methods: readonly Extract<keyof T, string>[]
): T | undefined =>
  isRecord(v) && methods.every((m) => typeof v[m] === 'function') ? (v as unknown as T) : undefined;

/** Whether the object has this key, so it can be read by it. */
export const isKeyOf = <K extends string>(
  o: { readonly [P in K]: unknown },
  key: string,
): key is K => Object.hasOwn(o, key);

/** The guard checks whatever it is given, so a call from the network can be handed on as it came. */
export const uncheckedGuard = <A extends string>(guard: Guard<A>) =>
  guard as unknown as Readonly<
    Record<
      Exclude<keyof Guard, 'run'>,
      (args: Readonly<Record<string, unknown>>) => Promise<unknown>
    >
  >;
