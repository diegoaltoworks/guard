import type { Asker, Grant, Guard, Intent, Result } from '../src/index.js';

/** What the caller has to do next. `denied` alone would hide which one it was. */
export const next = (r: Result) =>
  r.allowed ? 'allowed' : r.challenge ? 'challenge' : r.retryAfter !== undefined ? 'wait' : 'stop';

export type Visit<S extends string> = Intent<S> & Asker & { readonly visitor?: string };

/**
 * Callers that do as they are told: each keeps its latest challenge and grant for a
 * subject, and sends them back. Flat, to keep the tests short.
 */
export function visitors<S extends string>(guard: Guard<S>) {
  const kept = new Map<string, string>();
  const grants = new Map<string, Grant>();
  const open = (visit: Visit<S>) => {
    const { visitor = 'v1', signals, correlationId, ...rest } = visit;
    const intent = rest as unknown as Intent<S>;
    const key = JSON.stringify([visitor, intent.resource, intent.subject]);
    const keep = (result: Result) => {
      if (result.challenge) kept.set(key, result.challenge.id);
      if (result.grant) grants.set(key, result.grant);
      return result;
    };
    const id = kept.get(key);
    return {
      args: { intent, signals, correlationId },
      challenge: id === undefined ? undefined : { id },
      grant: grants.get(key),
      keep,
    };
  };
  return {
    ...guard,
    async request(visit: Visit<S>) {
      const { args, challenge, grant, keep } = open(visit);
      return keep(await guard.request({ ...args, challenge, grant }));
    },
    async respond({ answer, ...visit }: Visit<S> & { answer: string }) {
      const { args, challenge, keep } = open(visit as unknown as Visit<S>);
      return keep(
        await guard.respond({ ...args, challenge: { id: challenge?.id ?? 'none', answer } }),
      );
    },
    async redeem(visit: Visit<S>) {
      const { args, grant, keep } = open(visit);
      return keep(await guard.redeem({ ...args, grant }));
    },
    reportFailure: (visit: Visit<S>) => guard.reportFailure(open(visit).args),
  };
}
