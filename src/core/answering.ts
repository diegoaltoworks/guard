/** Checks an answer to a challenge, and gives a grant for a right one. */
import { randomUUID } from 'node:crypto';
import type { StoragePort } from '../ports/storage.js';
import { quietly } from '../shared/quietly.js';
import { isRecord } from '../shared/typed.js';
import { isFilled } from './call.js';
import { challenged, denied } from './finding.js';
import type { Finding, Verdict } from './finding.js';
import { describeChallenge } from './issuing.js';
import { readId } from './keys.js';
import type { Keys, Turn } from './keys.js';
import type { Run } from './pipeline.js';
import { requireChallenge } from './strategy/named-ports.js';
import type { NamedPorts } from './strategy/named-ports.js';
import { buildChallengeSettings } from './strategy/settings.js';
import type { GuardOptions } from './types.js';

export interface AnswerFinding extends Finding {
  /**
   * right: there is a grant. wrong: it counts as a failure. exhausted: wrong, and it was the last try.
   * unchecked: there was nothing to check it against, or the check failed, or a limit
   * is full, so it counts for nothing. elsewhere: the challenge is for another intent, so no try was used.
   */
  readonly answer: 'right' | 'wrong' | 'exhausted' | 'elsewhere' | 'unchecked';
  readonly result: Verdict['result'];
}

/** Counts the limits that the request left out. Answers with the refusal if one is full. */
export type CountRest = (rest: {
  readonly uncounted: Turn;
  readonly id: string;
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
  background,
}: {
  readonly storage: StoragePort;
  readonly keys: Keys;
  readonly ports: NamedPorts;
  readonly background: GuardOptions['background'];
}) {
  function forget({ call, strategy }: Run, id: string) {
    const port = requireChallenge(strategy, ports);
    if (typeof port.forget !== 'function') return;
    const tidy = async () => port.forget?.({ challenge: describeChallenge(call, id) });
    const work = tidy().catch(() => undefined);
    quietly(() => background?.({ work }));
  }

  async function exchangeForGrant(run: Run, id: string): Promise<AnswerFinding> {
    const { validForMs: grantMs } = buildChallengeSettings(run.strategy);
    const grant = { id: `${id}.${randomUUID()}` };
    const grantKey = keys.grant(grant.id);
    const passed =
      grantKey !== undefined &&
      (await storage.passChallenge({ key: keys.challenge(id), grantKey, grantMs }));
    if (!passed)
      return { answer: 'unchecked', outcome: 'failed', detail: 'answer_missing', result: denied };
    const result = { allowed: true, grant } as const;
    const right = {
      answer: 'right',
      outcome: 'allowed',
      detail: 'answer_correct',
      result,
    } as const;
    run.commit(right);
    forget(run, id);
    return right;
  }

  const unchecked = { answer: 'unchecked', outcome: 'failed', result: denied } as const;

  /** Undefined if the answer is right. */
  async function check(
    { call, strategy }: Run,
    id: string,
    answer: string,
  ): Promise<AnswerFinding | undefined> {
    const { maxTries } = buildChallengeSettings(strategy);
    const key = keys.challenge(id);
    const attempt = await storage.tryChallenge({ key, intentHash: keys.intent(call), maxTries });
    if (attempt.state !== 'ok') {
      if (attempt.state === 'missing') return { ...unchecked, detail: 'answer_missing' };
      if (attempt.state === 'changed')
        return { ...unchecked, answer: 'elsewhere', detail: 'intent_changed' };
      // Whoever used the last try has been counted for it. This may be a copy of a right answer.
      return { ...unchecked, detail: 'answer_exhausted' };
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
        answer,
      });
    } catch (error) {
      await endIfLast();
      return { ...unchecked, outcome: 'error', detail: 'verify_error', error, result };
    }
    // Nothing but true counts, whatever a port returns. And an answer counts only if the challenge was sent.
    if (isRight === true && attempt.issued) return undefined;
    await endIfLast();
    return attempt.last
      ? { answer: 'exhausted', outcome: 'failed', detail: 'answer_exhausted', result }
      : { answer: 'wrong', outcome: 'failed', detail: 'answer_wrong', result };
  }

  return {
    async tryAnswer(run: Run, sent: unknown, countRest: CountRest): Promise<AnswerFinding> {
      const id = readId(sent);
      if (id === undefined) return { ...unchecked, detail: 'answer_missing' };
      const problem = await check(run, id, readAnswer(sent));
      if (problem) return problem;

      // Before the exchange, so a full limit leaves the challenge to be answered again.
      const full = await countRest({ uncounted: keys.readUncounted(id), id });
      return full ? { ...full, answer: 'unchecked' } : exchangeForGrant(run, id);
    },
  };
}
export type Answering = ReturnType<typeof createAnswering>;
