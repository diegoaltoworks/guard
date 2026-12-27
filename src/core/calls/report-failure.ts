import { readCall } from '../call.js';
import { denied, findWorst } from '../finding.js';
import type { Judge } from '../judging.js';
import type { Pipeline } from '../pipeline.js';
import type { Guard } from '../types.js';

interface Parts {
  readonly handle: Pipeline;
  readonly judge: Judge;
}

export function createReportFailure({ handle, judge }: Parts): Guard['reportFailure'] {
  return async (args) => {
    await handle({
      kind: 'report_failure',
      call: readCall(args),
      body: async (run) => {
        const findings = await judge.countFailure(run);
        // `done` is a signal that this failure has just protected.
        const cause = findWorst(findings) ?? findings.find((f) => f.outcome === 'done');
        return { outcome: 'done', detail: 'failure_recorded', ...cause, result: denied };
      },
    });
  };
}
