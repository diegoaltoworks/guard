import { isList, isRecord } from './typed.js';

/** Not a Date, a Map or anything else with a class of its own. */
const isPlain = (v: object) => {
  const prototype: unknown = Object.getPrototypeOf(v);
  return prototype === null || prototype === Object.prototype;
};

/** The same metadata gives the same text, whatever order it was written in. */
export function toCanonical(value: unknown, path = 'metadata'): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean')
    return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (isList(value))
    return `[${Array.from(value, (v, i) => toCanonical(v, `${path}[${String(i)}]`)).join(',')}]`;
  if (isRecord(value) && isPlain(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${toCanonical(value[k], `${path}.${k}`)}`)
      .join(',')}}`;
  }
  // A value that silently vanished would leave the challenge open to more than was approved.
  throw new Error(`${path} must be plain JSON, not ${typeof value}`);
}
