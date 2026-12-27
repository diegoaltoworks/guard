/** A shop with guest checkout: an order number and postcode open an order. */
import { metrics } from '@opentelemetry/api';
import { Redis } from 'ioredis';
import { createGuard } from '@diegoaltoworks/guard';
import type { AnsweredChallenge, Intent, Signals } from '@diegoaltoworks/guard';
import { jsonLogger } from '@diegoaltoworks/guard/loggers';
import { localIssuer } from '@diegoaltoworks/guard/local-issuer';
import { openTelemetryMetrics } from '@diegoaltoworks/guard/opentelemetry';
import { fromIoredis, redisStorage } from '@diegoaltoworks/guard/redis';
import { env } from './env.js';

interface Order {
  id: string;
  email: string;
}
declare function findOrder(by: { number: string; postcode: string }): Promise<Order | null>;
declare function sendEmail(mail: { to: string; text: string }): Promise<void>;

const emailCode = localIssuer({
  secret: env('CODE_SECRET'),
  // Finds the address itself, so nothing a caller sends can choose where a code goes.
  send: async ({ code, challenge }) => {
    if (challenge.action !== 'lookup') throw new Error('unexpected action');
    const order = await findOrder({
      number: challenge.subject,
      postcode: challenge.metadata.postcode,
    }); // null if the postcode is wrong
    if (!order) return false;
    await sendEmail({ to: order.email, text: `Your code is ${code}` });
    return true;
  },
});

// Every number here is a placeholder. Tune it against your own traffic.
const guard = createGuard({
  storage: redisStorage({ run: fromIoredis({ client: new Redis(env('REDIS_URL')) }) }),
  secret: env('GUARD_SECRET'),
  strategies: {
    lookup: {
      level: 'open',
      limits: [
        // One source, many orders
        { per: 'device', count: 'distinct', max: 5, window: '1h', onHit: 'escalate' },
        { per: 'ipAgent', count: 'distinct', max: 20, window: '1h', onHit: 'escalate' },
        { per: 'ip', max: 100, window: '1m', onHit: 'wait' },
        // Many sources, one order
        { per: 'subject', count: 'failures', max: 10, window: '7d', onHit: 'protect' },
        // Many sources, many orders
        {
          per: 'action',
          count: 'failures',
          max: 2000,
          window: '5m',
          onHit: 'protect',
          protectFor: '15m',
        },
      ],
      escalation: {
        device: { steps: ['challenge', 'block 1h', 'ban'], shared: true },
        ipAgent: { steps: ['wait 30s', 'challenge', 'block 1h', 'block 24h'] },
      },
      challenge: { by: emailCode },
    },
  },
  metrics: openTelemetryMetrics({ meter: metrics.getMeter('guard') }),
  logger: jsonLogger(),
});

/** Built once for each request. See `callerFrom` in server.ts. */
interface Caller {
  signals: Signals;
}

/** Pass `challenge` back, with its answer, when the user has typed a code. */
export async function lookup({
  caller,
  number,
  postcode,
  challenge,
}: {
  caller: Caller;
  number: string;
  postcode: string;
  challenge?: AnsweredChallenge;
}) {
  const intent: Intent<'lookup'> = {
    resource: 'order',
    subject: number,
    action: 'lookup',
    metadata: { postcode }, // so your provider can check it. Hashed, never stored
  };
  const result = challenge
    ? await guard.respond({ intent, signals: caller.signals, challenge })
    : await guard.request({ intent, signals: caller.signals });
  // When there is a challenge, always say: "If those details match, we've sent a code."
  if (!result.allowed) return result;

  const order = await findOrder({ number, postcode });
  if (!order) {
    await guard.reportFailure({ intent, signals: caller.signals });
    return { allowed: false as const }; // the same for a wrong number or postcode
  }
  return { ...result, order };
}
