import type { AnswerFinding, Answering } from '../answering.js';
import { readCall } from '../call.js';
import { allowed, denied, findWorst } from '../finding.js';
import type { SignalFinding, Verdict } from '../finding.js';
import type { IssueQuota } from '../issue-quota.js';
import type { Judge } from '../judging.js';
import type { Pipeline, Run } from '../pipeline.js';
import { together } from '../together.js';
import type { Guard } from '../types.js';

interface Parts {
  readonly handle: Pipeline;
  readonly judge: Judge;
  readonly answering: Answering;
  readonly quota: IssueQuota;
}

export function createRespond({ handle, judge, answering, quota }: Parts): Guard['respond'] {
  async function countMistake(run: Run, { answer }: AnswerFinding) {
    if (answer !== 'wrong' && answer !== 'exhausted') return;
    const counted = await judge.countFailure(run);
    if (answer !== 'exhausted') return;
    // One mistake, one strike: skip anyone the failure count has just penalised.
    const penalised = counted.filter((f) => f.penalised).map((f) => f.signal);
    await judge.strikeExhausted(run, new Set(penalised));
  }

  async function decide(run: Run, challenge: unknown): Promise<Verdict> {
    const { strategy, gate } = run;
    if (strategy.mode === 'observe')
      return { outcome: 'allowed', detail: 'mode_observe', result: allowed };
    // The strategy may have changed since the challenge was issued. Asking again is safe.
    if (!strategy.challenge) return { outcome: 'failed', detail: 'answer_missing', result: denied };

    const findings = await judge.look(run, 'peek');
    // A wait is no reason to refuse an answer. Only blocks and bans are.
    const stop = findWorst(findings.filter((f) => f.outcome !== 'limited'));
    if (stop) return stop;

    const rest: SignalFinding[] = [];
    const check = () =>
      answering.tryAnswer(run, challenge, async (left) => {
        rest.push(...(await judge.countRest(run, left)));
        return findWorst(rest);
      });
    const checked = await gate({ step: 'verify', check });
    if (checked.answer === 'right')
      await together([quota.remember(run.call), judge.relax(run, [...findings, ...rest])]);
    await countMistake(run, checked);
    return checked;
  }

  return async ({ challenge, ...rest }) =>
    handle({ kind: 'respond', call: readCall(rest), body: (run) => decide(run, challenge) });
}
