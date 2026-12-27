import { readCall } from '../call.js';
import { allowed, denied, findWorst } from '../finding.js';
import type { Verdict } from '../finding.js';
import type { Grants } from '../grants.js';
import type { Judge } from '../judging.js';
import type { Pipeline, Run } from '../pipeline.js';
import { needsChallenge } from '../strategy/settings.js';
import type { Guard } from '../types.js';

interface Parts {
  readonly handle: Pipeline;
  readonly judge: Judge;
  readonly grants: Grants;
}

export function createRedeem({ handle, judge, grants }: Parts): Guard['redeem'] {
  async function decide(run: Run, held: unknown): Promise<Verdict> {
    const { call, strategy, gate } = run;
    if (strategy.mode === 'observe')
      return { outcome: 'allowed', detail: 'mode_observe', result: allowed };

    // Check first, so a blocked caller doesn't lose the grant.
    const isOpen = strategy.level === 'open';
    const findings = await judge.look(run, isOpen ? 'peek' : 'check');
    const stop = findWorst(findings);
    if (stop) return stop;

    const mustPass = needsChallenge(strategy, findings);
    // One that was sent has to be good, even where none was needed.
    const isSent = held !== undefined && held !== null;
    if (!mustPass && strategy.grants !== 'always' && !isSent)
      return { outcome: 'allowed', detail: 'grant_not_needed', result: allowed };
    const accept = mustPass ? (['passed'] as const) : (['allowed', 'passed'] as const);
    return gate({
      step: 'grant',
      check: async (): Promise<Verdict> =>
        (await grants.use(call, strategy, { held, accept }))
          ? { outcome: 'allowed', detail: 'grant_redeemed', result: allowed }
          : { outcome: 'failed', detail: 'no_grant', result: denied },
    });
  }

  return async ({ grant, ...rest }) =>
    handle({ kind: 'redeem', call: readCall(rest), body: (run) => decide(run, grant) });
}
