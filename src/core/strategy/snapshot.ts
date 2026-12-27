import { isList } from '../../shared/typed.js';
import { isPortField } from './resolve.js';

/**
 * A frozen copy, so nothing that is changed later can alter rules that have been checked.
 * Functions, promises and ports stay as they are.
 */
export function snapshot(value: unknown, key = ''): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (value instanceof Promise || isPortField(key, value)) return value;
  if (isList(value)) return Object.freeze(value.map((v) => snapshot(v)));
  return Object.freeze(
    Object.fromEntries(readFields(value).map(([k, v]) => [k, snapshot(v, k)] as const)),
  );
}

/** Inherited ones too. Without them, a rule could be dropped in silence. */
function readFields(value: object): readonly (readonly [string, unknown])[] {
  const inherited: unknown = Object.getPrototypeOf(value);
  const above =
    typeof inherited === 'object' && inherited !== null && inherited !== Object.prototype
      ? readFields(inherited)
      : [];
  return [...above, ...Object.entries(value)];
}
