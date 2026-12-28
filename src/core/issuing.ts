/** Starts a challenge: makes it, and has it sent. */
import { randomUUID } from 'node:crypto';
import type { IssuedChallenge } from '../ports/challenge.js';
import type { StoragePort } from '../ports/storage.js';
import { quietly } from '../shared/quietly.js';
import type { Call } from './call.js';
import { challenged, denied, wait } from './finding.js';
import type { Finding } from './finding.js';
import type { IssueQuota } from './issue-quota.js';
import { readId } from './keys.js';
import type { Keys, Turn } from './keys.js';
import type { Run } from './pipeline.js';
import { requireChallenge } from './strategy/named-ports.js';
import type { NamedPorts } from './strategy/named-ports.js';
import { buildChallengeSettings } from './strategy/settings.js';
import type { GuardOptions } from './types.js';

/** What the caller still holds from earlier calls. Plain JavaScript can send anything. */
export interface Held {
  readonly challenge?: unknown;
  readonly grant?: unknown;
}

/** What a challenge port is told about a challenge. */
export const describeChallenge = ({ intent }: Call, id: string): IssuedChallenge => ({
  id,
  resource: intent.resource,
  subject: intent.subject,
  action: intent.action,
  metadata: intent.metadata ?? {},
});

export function createIssuing({
  storage,
  keys,
  ports,
  quota,
  background,
}: {
  readonly storage: StoragePort;
  readonly keys: Keys;
  readonly ports: NamedPorts;
  readonly quota: IssueQuota;
  readonly background: GuardOptions['background'];
}) {
  /** The challenge the caller already has, if it is for this very intent. If not, it ends here, and so does a grant. */
  async function continueOrEnd(call: Call, held: Held): Promise<Finding | undefined> {
    const id = readId(held.challenge);
    if (id !== undefined) {
      const key = keys.challenge(id);
      if ((await storage.challengeIntent({ key })) === keys.intent(call))
        return { outcome: 'challenged', detail: 'challenge_pending', result: challenged(id) };
      // The caller has moved on to something else, so nothing from before may still count.
      await storage.remove({ keys: [key] });
    }
    const grantId = readId(held.grant);
    const grantKey = grantId === undefined ? undefined : keys.grant(grantId);
    if (grantKey) await storage.remove({ keys: [grantKey] });
    return undefined;
  }

  async function send({ call, strategy }: Run, id: string): Promise<Finding> {
    const { discreet, expiresMs } = buildChallengeSettings(strategy);
    const key = keys.challenge(id);
    // When discreet, the challenge stays. No answer to it can be right, and nobody can tell.
    const drop = () => (discreet ? Promise.resolve() : storage.remove({ keys: [key] }));

    const { full, release } = await quota.take(call, strategy);
    if (full) {
      await drop();
      const { signal, retryMs } = full;
      return { outcome: 'limited', detail: 'issue_limit', signal, result: wait(retryMs) };
    }
    let sent: unknown;
    try {
      const challenge = describeChallenge(call, id);
      const { signals } = call;
      sent = await requireChallenge(strategy, ports).issue({
        challenge,
        signals,
        expiresInMs: expiresMs,
      });
    } catch (error) {
      await Promise.all([drop(), release()]);
      return { outcome: 'error', detail: 'issue_error', error, result: denied };
    }
    if (sent !== true) {
      // Not counted: only challenges that were sent use up the subject's allowance.
      await Promise.all([drop(), release()]);
      return discreet
        ? { outcome: 'challenged', detail: 'decoy_issued', result: challenged(id) }
        : { outcome: 'failed', detail: 'no_recipient', result: denied };
    }
    await storage.markIssued({ key });
    return { outcome: 'challenged', detail: 'challenge_issued', result: challenged(id) };
  }

  return {
    async startChallenge(run: Run, held: Held, uncounted: Turn): Promise<Finding> {
      const { call, strategy, gate } = run;
      const { discreet, expiresMs } = buildChallengeSettings(strategy);
      const pending = await continueOrEnd(call, held);
      if (pending) return pending;

      const id = keys.challengeId(randomUUID(), uncounted);
      // Created first, so an answer can never arrive before it would work.
      await storage.createChallenge({
        key: keys.challenge(id),
        intentHash: keys.intent(call),
        ttlMs: expiresMs,
      });
      const sending = gate({ step: 'issue', check: () => send(run, id) });
      if (!discreet) return sending;
      // Waiting here would show, by the delay, that the details were right.
      const settled = sending.then(
        () => {},
        () => {},
      );
      quietly(() => background?.({ work: settled }));
      return { outcome: 'challenged', detail: 'challenge_issued', result: challenged(id) };
    },
  };
}
export type Issuing = ReturnType<typeof createIssuing>;
