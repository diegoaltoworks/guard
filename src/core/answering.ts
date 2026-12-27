/** Checks an answer to a challenge, and gives a grant for a right one. */
import { randomUUID } from 'node:crypto';
import type { StoragePort } from '../ports/storage.js';
import { isRecord } from '../shared/typed.js';
import { isFilled } from './call.js';
import type { Call } from './call.js';
import { challenged, denied } from './finding.js';
import type { Finding, Verdict } from './finding.js';
import type { IssueQuota } from './issue-quota.js';
import { describeChallenge } from './issuing.js';
import { readId } from './keys.js';
import type { Keys, Turn } from './keys.js';
import type { Run } from './pipeline.js';
import { requireChallenge } from './strategy/named-ports.js';
import type { NamedPorts } from './strategy/named-ports.js';
import { buildChallengeSettings } from './strategy/settings.js';

export interface AnswerFinding extends Finding {
  /**
   * right: there is a grant. wrong: it counts as a failure. exhausted: wrong, and it was the last try.
   * unchecked: there was nothing to check it against, or the check failed, or a limit
   * is full, so it counts for nothing.
   */
  readonly answer: 'right' | 'wrong' | 'exhausted' | 'unchecked';
  readonly result: Verdict['result'];
}

/** Counts the limits that the request left out. Answers with the refusal if one is full. */
export type CountRest = (rest: {
  readonly uncounted: Turn;
  readonly member: string;
}) => Promise<Verdict | undefined>;

/** The answer as text. Plain JavaScript can send anything, and a code may arrive as a number. */
function readAnswer(sent: unknown): string {
  const answer = isRecord(sent) ? sent['answer'] : undefined;
  if (typeof answer === 'number') return String(answer);
  return isFilled(answer) ? answer : '';
}

export function createAnswering({
  storage,
  keys,
  ports,
  quota,
}: {
  readonly storage: StoragePort;
  readonly keys: Keys;
  readonly ports: NamedPorts;
  readonly quota: IssueQuota;
}) {
  async function exchangeForGrant(call: Call, id: string, grantMs: number): Promise<AnswerFinding> {
    const grant = { id: `${id}.${randomUUID()}` };
    const grantKey = keys.grant(grant.id);
    const [passed] = await Promise.all([
      grantKey !== undefined &&
        storage.passChallenge({ key: keys.challenge(id), grantKey, grantMs }),
      quota.remember(call),
    ]);
    if (!passed)
      return { answer: 'unchecked', outcome: 'failed', detail: 'answer_missing', result: denied };
    const result = { allowed: true, grant } as const;
    return { answer: 'right', outcome: 'allowed', detail: 'answer_correct', result };
  }

  return {
    async tryAnswer(
      { call, strategy }: Run,
      sent: unknown,
      countRest: CountRest,
    ): Promise<AnswerFinding> {
      const { maxTries, validForMs } = buildChallengeSettings(strategy);
      const unchecked = { answer: 'unchecked', outcome: 'failed', result: denied } as const;
      const id = readId(sent);
      if (id === undefined) return { ...unchecked, detail: 'answer_missing' };

      const key = keys.challenge(id);
      const attempt = await storage.tryChallenge({ key, intentHash: keys.intent(call), maxTries });
      if (attempt.state !== 'ok') {
        if (attempt.state === 'missing') return { ...unchecked, detail: 'answer_missing' };
        if (attempt.state === 'changed') return { ...unchecked, detail: 'intent_changed' };
        // Tries that arrive together can pass the last one. Each is still a guess, so it counts.
        return { ...unchecked, answer: 'exhausted', detail: 'answer_exhausted' };
      }

      const result = attempt.last ? denied : challenged(id);
      const endIfLast = async () => {
        if (attempt.last) await storage.remove({ keys: [key] });
      };
      let isRight: unknown;
      try {
        isRight = await requireChallenge(strategy, ports).verify({
          challenge: describeChallenge(call, id),
          signals: call.signals,
          answer: readAnswer(sent),
        });
      } catch (error) {
        await endIfLast();
        return { ...unchecked, outcome: 'error', detail: 'verify_error', error, result };
      }
      // Nothing but true counts, whatever a port returns. And an answer counts only if the challenge was sent.
      if (isRight === true && attempt.issued) {
        // Before the exchange, so a full limit leaves the challenge to be answered again.
        const full = await countRest({ uncounted: keys.readUncounted(id), member: id });
        if (!full) return exchangeForGrant(call, id, validForMs);
        await endIfLast();
        return { ...full, answer: 'unchecked' };
      }
      await endIfLast();
      return attempt.last
        ? { answer: 'exhausted', outcome: 'failed', detail: 'answer_exhausted', result }
        : { answer: 'wrong', outcome: 'failed', detail: 'answer_wrong', result };
    },
  };
}
export type Answering = ReturnType<typeof createAnswering>;
