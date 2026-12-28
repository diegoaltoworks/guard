/** Puts the parts of a guard together. Each part has a file of its own. */
import { isSecret } from '../shared/typed.js';
import { createAnswering } from './answering.js';
import { createAdmin } from './calls/admin.js';
import { createRedeem } from './calls/redeem.js';
import { createReportFailure } from './calls/report-failure.js';
import { createRequest } from './calls/request.js';
import { createRespond } from './calls/respond.js';
import { createRun } from './calls/run.js';
import { createGrants } from './grants.js';
import { createIssueQuota } from './issue-quota.js';
import { createIssuing } from './issuing.js';
import { createJudging } from './judging.js';
import { createKeys } from './keys.js';
import { createPipeline } from './pipeline.js';
import { createReceipts } from './receipts.js';
import { createEmit } from './report.js';
import { createStrategyLoader } from './strategy/load.js';
import type { ActionName, Guard, GuardOptions, LiveGuardOptions } from './types.js';

export function createGuard<A extends ActionName>(options: LiveGuardOptions<A>): Guard<A>;
// Kept apart, because each gives a far clearer error than the two together.
// eslint-disable-next-line @typescript-eslint/unified-signatures
export function createGuard<A extends ActionName>(options: GuardOptions<A>): Guard<A>;
export function createGuard(options: GuardOptions | LiveGuardOptions): Guard {
  const { storage, secret, isBanned, background, timeoutMs, prefix = 'guard' } = options;
  if (!isSecret(secret)) throw new Error('secret must be at least 32 characters');
  if (timeoutMs !== undefined && !(timeoutMs >= 1 && timeoutMs <= 2 ** 31 - 1))
    throw new Error('timeoutMs must be a number of milliseconds, 1 or more');
  const ports = { challenges: options.challenges ?? {}, limiters: options.limiters ?? {} };

  const keys = createKeys({ secret, prefix });
  const emit = createEmit(options);
  const handle = createPipeline(createStrategyLoader(options.strategies, ports), emit, timeoutMs);

  const receipts = createReceipts({ storage, keys });
  const judge = createJudging({ storage, keys, ports, isBanned, receipts });
  const grants = createGrants({ storage, keys });
  const quota = createIssueQuota({ storage, keys });
  const issuing = createIssuing({ storage, keys, ports, quota, background });
  const answering = createAnswering({ storage, keys, ports, quota, receipts, background });

  const request = createRequest({ handle, judge, grants, issuing });
  const respond = createRespond({ handle, judge, answering });
  const redeem = createRedeem({ handle, judge, grants });
  return {
    request,
    respond,
    redeem,
    run: createRun({ request, respond, redeem }),
    reportFailure: createReportFailure({ handle, judge }),
    ...createAdmin({ storage, keys, emit, timeoutMs }),
  };
}
