import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http';
import type { ActionName, Guard } from '../core/types.js';
import { quietly } from '../shared/quietly.js';
import type { AppOf, ServiceAdminCall, ServiceCall } from './guard-service/apps.js';
import { readFields } from './guard-service/body.js';
import type { Reply } from './guard-service/body.js';
import { readCallName, createCalls, isAdmin } from './guard-service/calls.js';

export { appsByToken } from './guard-service/apps.js';
export type {
  AppWithTokens,
  CallingApp,
  ServiceAdminCall,
  ServiceCall,
} from './guard-service/apps.js';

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
  readonly appOf: AppOf<A>;
  /** Largest body accepted. Default 65536. */
  readonly maxBytes?: number;
  /** Called for every reply that is not a result. Log it: the app is told only the status. */
  readonly onProblem?: (problem: ServiceProblem) => void;
}

/** Filled in as the request is read, so that a problem can say as much as is known. */
interface Known {
  call?: ServiceCall | ServiceAdminCall;
  app?: string;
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
  const calls = createCalls(guard);

  async function answer(request: IncomingMessage, known: Known): Promise<Reply> {
    const call = request.method === 'POST' ? readCallName(request.url) : undefined;
    if (!call) return { status: 404 };
    known.call = call;
    const app = await appOf({ request });
    if (!app) return { status: 401 };
    known.app = app.name;
    if (isAdmin(call) && app.admin !== true) return { status: 403 };

    const read = await readFields(request, maxBytes);
    if ('refusal' in read) return read.refusal;
    return isAdmin(call) ? calls.admin(call, read.fields) : calls.guarded(call, app, read.fields);
  }

  async function handle(request: IncomingMessage, response: ServerResponse) {
    const known: Known = {};
    const { status, body, error } = await answer(request, known).catch(
      (thrown: unknown): Reply => ({ status: 500, error: thrown }),
    );
    response.writeHead(status, {
      'content-type': 'application/json',
      'cache-control': 'no-store',
    });
    response.end(JSON.stringify(body ?? {}));
    if (status !== 200) quietly(() => onProblem?.({ status, ...known, error }));
  }
  return (request, response) => void handle(request, response).catch(() => response.destroy());
}
