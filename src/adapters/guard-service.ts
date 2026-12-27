import { createHash } from 'node:crypto';
import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http';
import { toMs } from '../shared/duration.js';
import type { Guard } from '../core/types.js';
import { quietly } from '../shared/quietly.js';
import { isRecord, isSecret, oneOf, uncheckedGuard } from '../shared/typed.js';
import type { ActionName } from '../core/types.js';

const guarded = oneOf('request', 'respond', 'redeem', 'reportFailure');
const admin = oneOf('ban', 'unban', 'block', 'unblock');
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

export interface ServiceProblem {
  /** What the app was sent: 400, 401, 403, 404, 413 or 500. */
  readonly status: number;
  readonly call?: ServiceCall | ServiceAdminCall | undefined;
  /** The app's name, once it is known. */
  readonly app?: string | undefined;
  readonly error?: unknown;
}

export interface GuardServiceOptions<A extends ActionName = ActionName> {
  readonly guard: Guard<A>;
  /** Which app is calling. Undefined refuses it. `appsByToken` makes one. */
  readonly appOf: (from: {
    readonly request: IncomingMessage;
  }) => CallingApp<A> | undefined | Promise<CallingApp<A> | undefined>;
  /** Largest body accepted. Default 65536. */
  readonly maxBytes?: number;
  /** Called for every reply that is not a result. Log it: the app is told only the status. */
  readonly onProblem?: (problem: ServiceProblem) => void;
}

type Body = Readonly<Record<string, unknown>>;
interface Reply {
  readonly status: number;
  readonly body?: unknown;
  readonly error?: unknown;
}

/**
 * Puts a guard behind HTTP, for `remoteGuard` to call. Only this service needs the storage and the secrets.
 *
 *   POST /v1/request, /v1/respond, /v1/redeem  -> 200 and the result, allowed or not
 *   POST /v1/reportFailure, /v1/ban, /v1/unban, /v1/block, /v1/unblock  -> 200 and {}
 *
 * Works with `node:http`, or as a route in Express if nothing has read the body first.
 */
export function guardService<A extends ActionName>({
  guard,
  appOf,
  maxBytes = 65_536,
  onProblem,
}: GuardServiceOptions<A>): RequestListener {
  const calls = uncheckedGuard(guard);

  async function answer(
    request: IncomingMessage,
    seen: { call?: ServiceCall | ServiceAdminCall; app?: string },
  ): Promise<Reply> {
    const [, call] = /\/v1\/(\w+)$/.exec(request.url ?? '') ?? [];
    if (request.method !== 'POST' || !(guarded(call) || admin(call))) return { status: 404 };
    seen.call = call;
    const app = await appOf({ request });
    if (!app) return { status: 401 };
    seen.app = app.name;
    if (admin(call) && app.admin !== true) return { status: 403 };

    const text = await read(request, maxBytes);
    if (text === undefined) return { status: 413 };
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch (error) {
      return { status: 400, error };
    }
    if (!isRecord(body)) return { status: 400 };

    if (admin(call)) {
      const { signal, value, duration } = body;
      const timed = typeof duration === 'string' || typeof duration === 'number';
      if (!isText(signal) || !isText(value) || !(timed || duration === undefined))
        return { status: 400 };
      try {
        if (timed || call === 'block') toMs(duration);
      } catch (error) {
        return { status: 400, error };
      }
      await calls[call]({ signal, value, duration });
      return { status: 200, body: {} };
    }
    const { intent } = body;
    if (!isRecord(intent) || !isText(intent['action'])) return { status: 400 };
    if (!may(app, intent['action'], call)) return { status: 403 };
    try {
      return { status: 200, body: (await calls[call](argsFrom(body))) ?? {} };
    } catch (error) {
      // Storage errors become results. What is thrown is a mistake in the call.
      return { status: 400, error };
    }
  }

  async function handle(request: IncomingMessage, response: ServerResponse) {
    const seen: { call?: ServiceCall | ServiceAdminCall; app?: string } = {};
    const reply = await answer(request, seen).catch((error: unknown): Reply => ({
      status: 500,
      error,
    }));
    response.writeHead(reply.status, {
      'content-type': 'application/json',
      'cache-control': 'no-store',
    });
    response.end(JSON.stringify(reply.body ?? {}));
    if (reply.status !== 200)
      quietly(() => onProblem?.({ status: reply.status, ...seen, error: reply.error }));
  }
  return (request, response) => void handle(request, response).catch(() => response.destroy());
}

const isText = (v: unknown): v is string => typeof v === 'string' && v !== '';

function may(app: CallingApp, action: string, call: ServiceCall): boolean {
  const listed = new Map<string, readonly ServiceCall[] | undefined>(Object.entries(app.can)).get(
    action,
  );
  return listed?.includes(call) ?? false;
}

/** Only the fields that a guard takes, and only the ones that were sent. */
function argsFrom({ intent, signals, correlationId, challenge, grant }: Body): Body {
  return {
    intent,
    ...(signals === undefined ? {} : { signals }),
    ...(typeof correlationId === 'string' ? { correlationId } : {}),
    ...(challenge === undefined ? {} : { challenge }),
    ...(grant === undefined ? {} : { grant }),
  };
}

/** The body as text, or undefined if it is too large. The rest is still read, so the reply gets through. */
async function read(request: IncomingMessage, maxBytes: number): Promise<string | undefined> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size <= maxBytes) chunks.push(bytes);
  }
  return size > maxBytes ? undefined : Buffer.concat(chunks).toString('utf8');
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
}): GuardServiceOptions<A>['appOf'] {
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
