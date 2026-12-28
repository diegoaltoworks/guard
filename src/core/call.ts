/** One call to the guard: what is wanted, who wants it, and every signal it carries. */
import { toCanonical } from '../shared/canonical.js';
import { copyJson, entriesOf, isRecord } from '../shared/typed.js';
import { findLadderSignals } from './strategy/settings.js';
import type { Asker, From, Intent, Per, Strategy } from './types.js';

export interface Call extends From {
  readonly correlationId: string | undefined;
}
export type SignalValue = readonly [signal: Per, value: string];

const INTENT_FIELDS: readonly string[] = ['resource', 'subject', 'action', 'metadata'];

/** The guard works these out itself, so nobody can supply them. */
const RESERVED = ['subject', 'action', 'ipAgent'] as const;

export const isFilled = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/** Checks and copies, so that what the caller changes later can't alter a call in progress. */
export function readCall({
  intent,
  signals = {},
  correlationId,
}: Asker & { readonly intent: Intent }): Call {
  // Plain JavaScript can pass anything, and `null` is not caught by a default.
  if (!isRecord(signals)) throw new Error('signals must be an object');
  checkIntent(intent);
  const { resource, subject, action, metadata } = intent;
  const copy = metadata && { metadata: copyJson(metadata) };
  return { intent: { resource, subject, action, ...copy }, signals: { ...signals }, correlationId };
}

/** Throws on a mistake in the calling code. Plain JavaScript can pass anything, and none of it may be silently ignored. */
function checkIntent(intent: Intent) {
  if (!isRecord(intent)) throw new Error('pass the intent by name: { intent }');
  const extra = Object.keys(intent).find((k) => !INTENT_FIELDS.includes(k));
  if (extra !== undefined) throw new Error(`"${extra}" is not part of an intent`);
  const { resource, subject, action, metadata } = intent;
  if (!subject || !action || typeof action !== 'string')
    throw new Error('intent needs a subject and an action');
  // As text, every object would be the same subject.
  if (typeof subject !== 'string')
    throw new Error('intent.subject must be text, such as "user-42"');
  if (!isFilled(resource) || !/^[\w-]+$/.test(resource))
    throw new Error('intent.resource must name a kind of thing, such as "account"');
  if (metadata !== undefined && (typeof metadata !== 'object' || Array.isArray(metadata)))
    throw new Error('intent.metadata must be an object');
  toCanonical(metadata ?? {}); // throws on anything that can't be hashed faithfully
}

export function checkSignalNames({ signals }: Call) {
  for (const name of RESERVED)
    if (Object.hasOwn(signals, name)) throw new Error(`"${name}" can't be the name of a signal`);
}

/** Order 123 and payment 123 are different subjects. */
export const buildSubject = ({ intent }: Call) => `${intent.resource}:${intent.subject}`;

/** Every signal this call has, by name. Empty ones, and anything that isn't text, count as missing. */
export function buildSignals(call: Call): readonly SignalValue[] {
  const { ip, userAgent } = call.signals;
  const ipAgent = isFilled(ip) && isFilled(userAgent) ? JSON.stringify([ip, userAgent]) : undefined;
  return entriesOf<Per, unknown>({
    ...call.signals,
    ipAgent,
    subject: buildSubject(call),
    action: call.intent.action,
  }).flatMap(([name, value]) => (isFilled(value) ? [[name, value] as const] : []));
}

/** What tells one caller from another. The rest are shared by many people, or easy to change. */
export const findSources = (call: Call) =>
  buildSignals(call).filter(([signal]) => signal === 'device' || signal === 'ip');

/** What the strategy asks about and this call doesn't say. Without it, a check can't be made. */
export function findMissingSignals(call: Call, strategy: Strategy): readonly Per[] {
  const present = new Set(buildSignals(call).map(([signal]) => signal));
  const needed = new Set([...strategy.limits.map((l) => l.per), ...findLadderSignals(strategy)]);
  return [...needed].filter((signal) => !present.has(signal));
}
