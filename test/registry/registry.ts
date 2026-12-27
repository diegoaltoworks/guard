/** The registry, filled in, and what it then refuses. Checked by `bun run typecheck`. */
import { createGuard } from '@diegoaltoworks/guard';
import type {
  ActionName,
  ChallengePort,
  Intent,
  Limit,
  LimiterPort,
  StrategySource,
  StoragePort,
} from '@diegoaltoworks/guard';
import { flaggedStrategies } from '@diegoaltoworks/guard/flags';

declare module '@diegoaltoworks/guard' {
  interface Actions {
    transfer: { resource: 'order'; metadata: { amount: number; reason?: string } };
    lookup: { resource: 'order' };
    login: { resource: 'account' };
  }
  interface Signals {
    partner?: string | undefined;
  }
  interface Challenges {
    emailCode: true;
    smsCode: true;
  }
  interface Limiters {
    global: true;
  }
}

declare const storage: StoragePort;
declare const port: ChallengePort;
declare const limiter: LimiterPort;
const limits = [{ per: 'partner', max: 5, window: '1h' }] as const;
const who = { signals: { partner: 'p', ip: '1' } } as const;

export const guard = createGuard({
  storage,
  secret: 'x',
  challenges: { emailCode: port, smsCode: port },
  limiters: { global: limiter },
  strategies: {
    transfer: {
      level: 'sensitive',
      limits: [
        {
          per: 'device',
          window: '1h',
          max: ({ intent }) => (intent.metadata.amount > 500 ? 1 : 5),
        },
      ],
      challenge: { by: ({ intent }) => (intent.metadata.amount > 500 ? 'smsCode' : 'emailCode') },
    },
    lookup: { level: 'open', limits },
    login: async ({ intent }) => ({
      level: intent.resource === 'account' ? ('open' as const) : ('sensitive' as const),
      limits,
      challenge: { by: 'emailCode' as const },
    }),
  },
});

export async function calls() {
  await guard.request({
    ...who,
    intent: { resource: 'order', subject: 'A', action: 'transfer', metadata: { amount: 5 } },
  });
  await guard.request({ ...who, intent: { resource: 'account', subject: 'A', action: 'login' } });
  // @ts-expect-error a transfer needs its metadata
  await guard.request({ ...who, intent: { resource: 'order', subject: 'A', action: 'transfer' } });
  await guard.request({
    ...who,
    // @ts-expect-error amount is a number
    intent: { resource: 'order', subject: 'A', action: 'transfer', metadata: { amount: '5' } },
  });
  await guard.request({
    ...who,
    // @ts-expect-error amount is missing
    intent: { resource: 'order', subject: 'A', action: 'transfer', metadata: {} },
  });
  await guard.request({
    ...who,
    // @ts-expect-error a transfer is on a order
    intent: { resource: 'account', subject: 'A', action: 'transfer', metadata: { amount: 5 } },
  });
  await guard.request({
    ...who,
    // @ts-expect-error login has no metadata
    intent: { resource: 'account', subject: 'A', action: 'login', metadata: { a: 1 } },
  });
  await guard.request({
    ...who,
    // @ts-expect-error no such action
    intent: { resource: 'order', subject: 'A', action: 'trasnfer', metadata: { amount: 5 } },
  });
}

// @ts-expect-error no such action
export const a: ActionName = 'trasnfer';
// @ts-expect-error no such signal
export const b: Limit = { per: 'partnr', max: 1, window: '1m' };
// @ts-expect-error no such limiter
export const c: Limit = { per: 'ip', limiter: 'globl' };
// @ts-expect-error no such challenge
export const d: StrategySource<'transfer'> = {
  level: 'sensitive',
  limits,
  challenge: { by: 'emailCod' },
};
export const e: StrategySource<'transfer'> = {
  level: 'open',
  // @ts-expect-error no such field in this action's metadata
  // eslint-disable-next-line @typescript-eslint/no-unsafe-return -- the mistake below is the point
  limits: [{ per: 'ip', window: '1h', max: ({ intent }) => intent.metadata.amuont }],
};
export const f = createGuard({
  storage,
  secret: 'x',
  // @ts-expect-error every named challenge must be supplied
  challenges: { emailCode: port },
  strategies: { lookup: { level: 'open', limits } },
});
export const transfer: Intent<'transfer'> = {
  resource: 'order',
  subject: 'A',
  action: 'transfer',
  metadata: { amount: 1 },
};
export const flagged = flaggedStrategies({
  defaults: { lookup: { level: 'open', limits } },
  read: ({ intent }) => intent.action === 'lookup',
});
