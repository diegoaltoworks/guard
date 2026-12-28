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

/** What a grant stands for: a passed challenge, or only an allowed request. One can't pass for the other. */
export type Proof = 'passed' | 'allowed';

/** When a signal is judged: 0 is the caller's own, and 3 is what everyone shares. 4 is after them all. */
export type Turn = 0 | 1 | 2 | 3 | 4;
const TURNS: readonly Turn[] = [0, 1, 2, 3, 4];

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

  /** Still a UUID, because a challenge port may keep it in a column for one. */
  const markId = (random: string, uncounted: Turn) => {
    const start = random.slice(0, 24);
    const mark = Buffer.from(hash('uncounted', start, String(uncounted)), 'base64url');
    return start + mark.toString('hex').slice(0, 12);
  };

  /** What a challenge is for. Change anything here, and its answer and its grant are useless. */
  const hashIntent = (
    { intent: { resource, subject, action, metadata } }: Call,
    proof: Proof = 'passed',
  ) =>
    hash(
      proof === 'passed' ? 'intent' : 'intent allowed',
      resource,
      subject,
      action,
      toCanonical(metadata ?? {}),
    );

  return {
    /** Observing keeps its own state, so it can never affect a strategy that enforces. */
    signal: ({ signal, value, suffix, strategy }: SignalKey) =>
      counted(signal, value, suffix, strategy?.mode === 'observe' ? `${prefix}:observe` : prefix),

    /** Where the challenges sent for one subject are counted: all of them, or those one source asked for. */
    issues: ({ intent }: Call, source: readonly string[], suffix: string) =>
      counted('issues', JSON.stringify([intent.resource, intent.subject, ...source]), suffix),

    /**
     * An id that also says from which turn on nothing has been counted. Whoever doesn't know the
     * secret can't tell, so it gives away nothing about why there is a challenge.
     */
    challengeId: markId,
    readUncounted: (id: string): Turn => TURNS.find((turn) => markId(id, turn) === id) ?? 4,

    challenge: (id: string) => `${prefix}:{${hash('challenge', id)}}:challenge`,

    /** Where it is noted what has been done for a challenge. */
    receipt: (id: string, what: string) => `${prefix}:{${hash('challenge', id)}}:receipt:${what}`,
    /** One count of one limiter. Its rules are part of it, because a stricter one has not been asked yet. */
    limiterCount: (limiter: string, key: string) => hash('limiter', limiter, key),
    /** An answer to one challenge, for one intent. */
    answer: (call: Call, id: string, answer: string) =>
      hash('answer', id, hashIntent(call, 'passed'), answer.trim()),

    /** A grant's id starts with its challenge's, because stores that shard must keep the two together. */
    grant: (id: string) => {
      const [challenge, own, ...more] = id.split('.');
      return challenge && own && !more.length
        ? `${prefix}:{${hash('challenge', challenge)}}:grant:${hash('grant', own)}`
        : undefined;
    },

    /** One subject, as a member of a window that counts different ones. */
    subject: (call: Call) => hash('subject', buildSubject(call)),

    intent: hashIntent,
  };
}
export type Keys = ReturnType<typeof createKeys>;
