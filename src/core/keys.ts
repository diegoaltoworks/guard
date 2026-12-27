/**
 * Every key in the storage. Identifiers are hashed, so no IPs, emails or references sit there.
 * The {braces} mark which keys belong together, for stores that shard.
 */
import { createHmac } from 'node:crypto';
import { toCanonical } from '../shared/canonical.js';
import { isRecord } from '../shared/typed.js';
import { isFilled, buildSubject } from './call.js';
import type { Call } from './call.js';
import type { Per, Strategy } from './types.js';

export interface SignalKey {
  readonly signal: Per;
  readonly value: string;
  readonly suffix: string;
  /** Default: enforcing. */
  readonly strategy?: Strategy;
}

/** The id a caller sent back. Undefined if it is missing or odd, so nothing can match. */
export function readId(sent: unknown): string | undefined {
  const id = isRecord(sent) ? sent['id'] : undefined;
  return isFilled(id) && id.length <= 100 ? id : undefined;
}

export function createKeys({
  secret,
  prefix,
}: {
  readonly secret: string;
  readonly prefix: string;
}) {
  const hash = (...parts: readonly string[]) =>
    createHmac('sha256', secret).update(JSON.stringify(parts)).digest('base64url');

  const counted = (kind: string, value: string, suffix: string, root = prefix) =>
    `${root}:{${hash('signal', kind, value)}}:${suffix}`;

  return {
    /** Observing keeps its own state, so it can never affect a strategy that enforces. */
    signal: ({ signal, value, suffix, strategy }: SignalKey) =>
      counted(signal, value, suffix, strategy?.mode === 'observe' ? `${prefix}:observe` : prefix),

    /** Where the challenges sent for one subject are counted: all of them, or those one source asked for. */
    issues: ({ intent }: Call, source: readonly string[], suffix: string) =>
      counted('issues', JSON.stringify([intent.resource, intent.subject, ...source]), suffix),

    challenge: (id: string) => `${prefix}:{${hash('challenge', id)}}:challenge`,

    /** A grant's id starts with its challenge's, because stores that shard must keep the two together. */
    grant: (id: string) => {
      const [challenge, own, ...more] = id.split('.');
      return challenge && own && !more.length
        ? `${prefix}:{${hash('challenge', challenge)}}:grant:${hash('grant', own)}`
        : undefined;
    },

    /** One subject, as a member of a window that counts different ones. */
    subject: (call: Call) => hash('subject', buildSubject(call)),

    /** What a challenge is for. Change anything here, and its answer and its grant are useless. */
    intent: ({ intent: { resource, subject, action, metadata } }: Call) =>
      hash('intent', resource, subject, action, toCanonical(metadata ?? {})),
  };
}
export type Keys = ReturnType<typeof createKeys>;
