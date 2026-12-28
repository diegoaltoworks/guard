import { readCall } from '../call.js';
import type { Guard } from '../types.js';

/** The other three calls in one, for an app that asks and acts. */
export function createRun({
  request,
  respond,
  redeem,
}: Pick<Guard, 'request' | 'respond' | 'redeem'>): Guard['run'] {
  return async ({ act, challenge, ...rest }) => {
    // One copy for both calls below.
    const args = { ...rest, ...readCall(rest) };
    const answer = challenge?.answer;
    const first =
      challenge && answer !== undefined
        ? await respond({ ...args, challenge: { id: challenge.id, answer } })
        : await request({ ...args, challenge });
    if (!first.allowed) return first;
    const redeemed = await redeem({ ...args, grant: first.grant });
    if (!redeemed.allowed) return redeemed;
    return { allowed: true, result: await act() };
  };
}
