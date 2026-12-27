import { toCanonical } from '../shared/canonical.js';
import type { Guard } from '../core/types.js';
import { quietly } from '../shared/quietly.js';
import { HttpError, createPoster } from './shared/post.js';
import type { Remote } from './shared/post.js';
import { isRecord } from '../shared/typed.js';
import type { ActionName, Asker, Result, Stop } from '../core/types.js';

export { HttpError };

export interface RemoteGuardOptions<A extends ActionName = ActionName> extends Remote {
  /**
   * Open actions whose `request` may go ahead when the service can't be reached. The service
   * can't say, so it is set here. Never a sensitive one. Default none.
   */
  allowWhenDown?: readonly NoInfer<A>[];
  /** Told when the service can't be reached, or fails. The caller only sees a refusal. */
  onError?: (problem: {
    readonly call: string;
    readonly action: string;
    readonly error: unknown;
  }) => void;
}

/** Every method of a `Guard` but `run`, which is for one app that both asks and acts. */
export type RemoteGuard<A extends ActionName = ActionName> = Omit<Guard<A>, 'run'>;

const denied: Stop = { allowed: false };

/**
 * A guard that runs in another service: see `guardService`. It has the same calls, and needs
 * no storage, rules or secrets of its own.
 *
 * If the service can't be reached, the answer is no. A call is never repeated, because the
 * first may have been received. Throws an `HttpError`, with its
 * `status`, if the service says that the call itself is wrong.
 */
export function remoteGuard<A extends ActionName = ActionName>({
  allowWhenDown = [],
  onError,
  ...remote
}: RemoteGuardOptions<A>): RemoteGuard<A> {
  const post = createPoster({ ...remote, name: 'The guard service' });
  const open = new Set<string>(allowWhenDown);

  /** The reply, or `down` if there was none. */
  async function ask<T, D>(
    call: string,
    args: Asker & { readonly intent: { readonly action: string; readonly metadata?: unknown } },
    read: (reply: unknown) => T,
    down: D,
  ): Promise<T | D> {
    // JSON would drop what it can't carry, and the service could not tell.
    toCanonical(args.intent.metadata ?? {});
    try {
      return read(await post({ path: `v1/${call}`, body: args }));
    } catch (error) {
      if (
        error instanceof HttpError &&
        error.status >= 400 &&
        error.status < 500 &&
        ![408, 429].includes(error.status)
      )
        throw error;
      quietly(() => onError?.({ call, action: args.intent.action, error }));
      return down;
    }
  }
  const tell = async (call: string, body: unknown) =>
    void (await post({ path: `v1/${call}`, body }));

  return {
    request: (args) =>
      ask('request', args, readResult, open.has(args.intent.action) ? { allowed: true } : denied),
    respond: (args) => ask('respond', args, readResult, denied),
    redeem: (args) => ask('redeem', args, readResult, denied),
    reportFailure: (args) => ask('reportFailure', args, () => undefined, undefined),
    ban: (who) => tell('ban', who),
    unban: (who) => tell('unban', who),
    block: (who) => tell('block', who),
    unblock: (who) => tell('unblock', who),
  };
}

/** Only `true` allows. Anything that isn't a result counts as a failure of the service. */
function readResult(reply: unknown): Result {
  const { allowed, grant, challenge, retryAfter }: Readonly<Record<string, unknown>> = isRecord(
    reply,
  )
    ? reply
    : {};
  const id = (v: unknown) =>
    isRecord(v) && typeof v['id'] === 'string' ? { id: v['id'] } : undefined;
  if (allowed === true) {
    const held = id(grant);
    return held ? { allowed, grant: held } : { allowed };
  }
  if (allowed !== false) throw new Error('The guard service did not answer with a result');
  const asked = id(challenge);
  if (asked) return { allowed, challenge: asked };
  return typeof retryAfter === 'number' ? { allowed, retryAfter } : { allowed };
}
