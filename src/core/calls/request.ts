import { readCall } from '../call.js';
import { allowed, denied, findWorst } from '../finding.js';
import type { Verdict } from '../finding.js';
import type { Grants } from '../grants.js';
import type { Issuing } from '../issuing.js';
import type { Judge } from '../judging.js';
import type { Pipeline, Run } from '../pipeline.js';
import { together } from '../together.js';
import type { Guard, RequestArgs } from '../types.js';

interface Parts {
  readonly handle: Pipeline;
  readonly judge: Judge;
  readonly grants: Grants;
  readonly issuing: Issuing;
}

export function createRequest({ handle, judge, grants, issuing }: Parts): Guard['request'] {
  const findGrant = ({ call, strategy, gate }: Run, grant: unknown) =>
    gate({
      step: 'grant',
      check: async () =>
        (await grants.isActive(call, strategy, grant))
          ? { outcome: 'passed', detail: 'grant_active' }
          : { outcome: 'skipped', detail: 'no_grant' },
    });

  async function decide(
    run: Run,
    held: Pick<RequestArgs, 'challenge' | 'grant'>,
  ): Promise<Verdict> {
    const { strategy, gate } = run;
    const [findings, grant] = await together([
      judge.countRequest(run),
      strategy.challenge && findGrant(run, held.grant),
    ]);
    const stop = findWorst(findings);
    if (stop) return stop;

    const escalated = findings.find((f) => f.outcome === 'challenged');
    const guarded = findings.find((f) => f.isProtected);
    const hasGrant = grant?.outcome === 'passed';
    const needsGrant = strategy.level === 'sensitive' || guarded !== undefined;
    if (strategy.challenge && (escalated || (needsGrant && !hasGrant))) {
      const signal = (escalated ?? guarded)?.signal;
      const cause = signal ? { signal } : {};
      if (strategy.mode === 'observe') {
        // Nobody is really challenged, so assume they would have passed.
        if (escalated) await judge.relax(run, findings);
        return { ...cause, outcome: 'challenged', detail: 'mode_observe', result: allowed };
      }
      const check = () => issuing.startChallenge(run, held);
      const started = await gate({ step: 'challenge', check });
      return { ...cause, ...started, result: started.result ?? denied };
    }
    // Validation prevents this. If it ever happens, refuse.
    if (escalated) return { ...escalated, result: denied };
    return {
      outcome: 'allowed',
      result: hasGrant ? { allowed: true, grant: held.grant } : allowed,
    };
  }

  return async ({ challenge, grant, ...rest }) =>
    handle({
      kind: 'request',
      call: readCall(rest),
      whenDown: (strategy) => (strategy.onStorageError === 'allowed' ? allowed : denied),
      body: (run) => decide(run, { challenge, grant }),
    });
}
