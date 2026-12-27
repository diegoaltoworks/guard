import type { StoragePort } from '../../ports/storage.js';
import { isList, oneOf } from '../../shared/typed.js';
import type { RedisEval } from './clients.js';
import {
  AGE,
  CREATE,
  GRANT,
  INTENT,
  JUDGE,
  MARK,
  PASS,
  PUT,
  REDEEM,
  REMOVE,
  TRY,
  UNCOUNT,
} from './scripts.js';

const isState = oneOf('ok', 'limited', 'protect', 'wait', 'challenge', 'block', 'ban');
const isLost = oneOf('changed', 'exhausted', 'missing');

/** What a script answered: a list of text and numbers. Anything else means the wrong thing is listening. */
function reply(answer: unknown) {
  if (!isList(answer)) throw new Error('Redis did not answer with a list');
  const [first, ...rest] = answer;
  return { state: String(first), rest };
}

export function redisStorage({ run: send }: { readonly run: RedisEval }): StoragePort {
  const run = (script: string, keys: readonly string[], args: readonly string[]) =>
    send({ script, keys, args });
  return {
    async judge({ mode, keys, windows, ladder, burst, burstMs, persist, persistMs, memoryMs }) {
      const jump = ladder.findIndex((s) => s.kind === 'block' || s.kind === 'ban') + 1;
      const {
        state,
        rest: [started, retryMs, isProtected, byBurst],
      } = reply(
        await run(
          JUDGE,
          [
            keys.ban,
            keys.block,
            keys.protect,
            keys.strikes,
            keys.wait,
            keys.challenge,
            keys.ignored,
            keys.persisted,
            ...windows.map((w) => w.key),
          ],
          [
            mode,
            memoryMs,
            burst,
            burstMs,
            persist,
            persistMs,
            jump,
            ladder.length,
            ...ladder.flatMap((s) => [s.kind, s.ms]),
            ...windows.flatMap((w) => [w.member, w.windowMs, w.max, w.onHit, w.protectMs]),
          ].map(String),
        ),
      );
      if (!isState(state)) throw new Error(`Redis answered with an unknown state "${state}"`);
      return {
        state,
        started: Number(started) === 1,
        retryMs: Number(retryMs),
        protected: Number(isProtected) === 1,
        burst: Number(byBurst) === 1,
      };
    },
    async put({ key, ttlMs }) {
      await run(PUT, [key], [ttlMs === undefined ? '' : String(ttlMs)]);
    },
    async remove({ keys }) {
      await run(REMOVE, keys, []);
    },
    async uncount({ key, member }) {
      await run(UNCOUNT, [key], [member]);
    },
    async createChallenge({ key, intentHash, ttlMs }) {
      await run(CREATE, [key], [intentHash, String(ttlMs)]);
    },
    async markIssued({ key }) {
      await run(MARK, [key], []);
    },
    async challengeIntent({ key }) {
      const intent = await run(INTENT, [key], []);
      return typeof intent === 'string' ? intent : null;
    },
    async tryChallenge({ key, intentHash, maxTries }) {
      const {
        state,
        rest: [last, issued],
      } = reply(await run(TRY, [key], [intentHash, String(maxTries)]));
      if (state === 'ok') return { state, last: Number(last) === 1, issued: Number(issued) === 1 };
      if (isLost(state)) return { state };
      throw new Error(`Redis answered with an unknown state "${state}"`);
    },
    async passChallenge({ key, grantKey, grantMs }) {
      return Number(await run(PASS, [key, grantKey], [String(grantMs)])) === 1;
    },
    async createGrant({ key, intentHash, ttlMs }) {
      await run(GRANT, [key], [intentHash, String(ttlMs)]);
    },
    async grantAge({ key, intentHash }) {
      const age = Number(await run(AGE, [key], [intentHash]));
      return age < 0 ? null : age;
    },
    async redeemGrant({ key, intentHash, maxAgeMs }) {
      return Number(await run(REDEEM, [key], [intentHash, String(maxAgeMs)])) === 1;
    },
  };
}
