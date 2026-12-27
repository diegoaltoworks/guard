/** Who may call the service, and what each app may do. */
import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { ActionName } from '../../core/types.js';
import { isSecret } from '../../shared/typed.js';

/** What an app can be allowed to do with an action. */
export type ServiceCall = 'request' | 'respond' | 'redeem' | 'reportFailure';
export type ServiceAdminCall = 'ban' | 'unban' | 'block' | 'unblock';

/** An app that calls the service, and all that it may do. */
export interface CallingApp<A extends ActionName = ActionName> {
  readonly name: string;
  /** The calls it may make, for each action. Anything not listed is refused. */
  readonly can: { readonly [K in A]?: readonly ServiceCall[] };
  /** May ban, unban, block and unblock. Default false. */
  readonly admin?: boolean;
}

/** Which app is calling. Undefined refuses it. */
export type AppOf<A extends ActionName = ActionName> = (from: {
  readonly request: IncomingMessage;
}) => CallingApp<A> | undefined | Promise<CallingApp<A> | undefined>;

export function canCall(app: CallingApp, action: string, call: ServiceCall): boolean {
  const listed = new Map<string, readonly ServiceCall[] | undefined>(Object.entries(app.can)).get(
    action,
  );
  return listed?.includes(call) ?? false;
}

export interface AppWithTokens<A extends ActionName = ActionName> extends CallingApp<A> {
  /** At least 32 characters each. List the new one beside the old one while you change it. */
  readonly tokens: readonly string[];
}

const digest = (token: string) => createHash('sha256').update(token).digest('hex');

/** Knows each app by the token in `authorization: Bearer ...`. */
export function appsByToken<A extends ActionName = ActionName>({
  apps,
}: {
  readonly apps: readonly AppWithTokens<A>[];
}): AppOf<A> {
  // Looked up by its hash, so how long it takes says nothing about the token.
  const known = new Map<string, CallingApp<A>>();
  for (const { tokens, ...app } of apps) {
    if (tokens.length === 0) throw new Error(`${app.name} has no token`);
    for (const token of tokens) {
      if (!isSecret(token))
        throw new Error(`A token for ${app.name} is shorter than 32 characters`);
      if (known.has(digest(token)))
        throw new Error(`${app.name} has a token that is already in use`);
      known.set(digest(token), app);
    }
  }
  return ({ request }) => {
    const [, token] = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? '') ?? [];
    return token === undefined ? undefined : known.get(digest(token));
  };
}
