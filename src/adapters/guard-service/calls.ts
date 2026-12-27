/** Makes the call that an app asked for, once the app is known. */
import type { Guard } from '../../core/types.js';
import { toMs } from '../../shared/duration.js';
import { isRecord, oneOf, uncheckedGuard } from '../../shared/typed.js';
import { canCall } from './apps.js';
import type { CallingApp, ServiceAdminCall, ServiceCall } from './apps.js';
import type { Fields, Reply } from './body.js';

const isGuarded = oneOf('request', 'respond', 'redeem', 'reportFailure');
export const isAdmin = oneOf('ban', 'unban', 'block', 'unblock');

/** The call that a path names. */
export function readCallName(url = ''): ServiceCall | ServiceAdminCall | undefined {
  const [, name] = /\/v1\/(\w+)$/.exec(url) ?? [];
  return isGuarded(name) || isAdmin(name) ? name : undefined;
}

export function createCalls<A extends string>(guard: Guard<A>) {
  const calls = uncheckedGuard(guard);
  return {
    async admin(name: ServiceAdminCall, { signal, value, duration }: Fields): Promise<Reply> {
      if (!isText(signal) || !isText(value)) return { status: 400 };
      try {
        // Checked here, because once the guard has it, an error means that the storage failed.
        if (duration !== undefined || name === 'block') toMs(duration);
      } catch (error) {
        return { status: 400, error };
      }
      await calls[name]({ signal, value, duration });
      return { status: 200, body: {} };
    },

    async guarded(name: ServiceCall, app: CallingApp, fields: Fields): Promise<Reply> {
      const { intent } = fields;
      if (!isRecord(intent) || !isText(intent['action'])) return { status: 400 };
      if (!canCall(app, intent['action'], name)) return { status: 403 };
      try {
        return { status: 200, body: (await calls[name](buildArgs(fields))) ?? {} };
      } catch (error) {
        // Storage errors become results. What is thrown is a mistake in the call.
        return { status: 400, error };
      }
    },
  };
}

const isText = (v: unknown): v is string => typeof v === 'string' && v !== '';

/** Only the fields that a guard takes, and only the ones that were sent. */
function buildArgs({ intent, signals, correlationId, challenge, grant }: Fields): Fields {
  return {
    intent,
    ...(signals === undefined ? {} : { signals }),
    ...(typeof correlationId === 'string' ? { correlationId } : {}),
    ...(challenge === undefined ? {} : { challenge }),
    ...(grant === undefined ? {} : { grant }),
  };
}
