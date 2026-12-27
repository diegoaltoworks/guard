import { createHash } from 'node:crypto';
import { isList, oneOf } from '../core/typed.js';
import type { StoragePort } from '../ports/storage.js';

/** Runs a Lua script. Adapt any Redis client to this shape. */
export type RedisEval = (call: {
  readonly script: string;
  readonly keys: readonly string[];
  readonly args: readonly string[];
}) => Promise<unknown>;

const NOW = `local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
`;

// KEYS: ban, block, protect, strikes, wait, challenge, ignored, persisted, windows...
// ARGV: mode, memory, burst, burst window, persist, persist window, jump step, step count, (kind, ms)...,
//       then for each window: member, window, max, onHit, protect ms
const JUDGE = `${NOW}
local mode, memory = ARGV[1], ARGV[2]
local burst, jump, steps = tonumber(ARGV[3]), tonumber(ARGV[7]), tonumber(ARGV[8])
local persist = tonumber(ARGV[5])

local function say(state, started, retry, byBurst)
  return {state, started, math.max(0, retry), redis.call('EXISTS', KEYS[3]), byBurst}
end
local function apply(i, byBurst)
  local kind, ms = ARGV[7 + 2 * i], ARGV[8 + 2 * i]
  redis.call('DEL', KEYS[5], KEYS[6], KEYS[7], KEYS[8])
  if kind == 'wait' then redis.call('SET', KEYS[5], 1, 'PX', ms)
  elseif kind == 'challenge' then redis.call('SET', KEYS[6], 1, 'PX', memory)
  elseif kind == 'block' then redis.call('SET', KEYS[2], 1, 'PX', ms)
  elseif ms == '0' then redis.call('SET', KEYS[1], 1)
  else redis.call('SET', KEYS[1], 1, 'PX', ms) end
  return say(kind, 1, tonumber(ms), byBurst)
end
local function strike()
  if steps == 0 then return say('ok', 0, 0, 0) end
  local strikes = redis.call('INCR', KEYS[4])
  redis.call('PEXPIRE', KEYS[4], memory)
  return apply(math.min(strikes, steps), 0)
end

local ban = redis.call('PTTL', KEYS[1])
if ban ~= -2 then return say('ban', 0, ban, 0) end
local block = redis.call('PTTL', KEYS[2])
if block ~= -2 then return say('block', 0, block, 0) end
if mode == 'check' then return say('ok', 0, 0, 0) end

local active, left = nil, redis.call('PTTL', KEYS[5])
if left ~= -2 then active = 'wait'
elseif redis.call('EXISTS', KEYS[6]) == 1 then active = 'challenge'; left = 0 end

if mode == 'peek' then
  if active then return say(active, 0, left, 0) end
  return say('ok', 0, 0, 0)
end
if mode == 'exhausted' and active == 'challenge' then
  if steps > 0 then return strike() end
  return say('challenge', 0, 0, 0)
end
if active and mode ~= 'failure' then
  local ignored = redis.call('INCR', KEYS[7])
  if ignored == 1 then redis.call('PEXPIRE', KEYS[7], ARGV[4]) end
  if burst > 0 and ignored >= burst and jump > 0 then
    redis.call('SET', KEYS[4], jump, 'PX', memory)
    return apply(jump, 1)
  end
  if mode == 'request' and active == 'challenge' and persist > 0 and steps > 0 then
    local persisted = redis.call('INCR', KEYS[8])
    if persisted == 1 then redis.call('PEXPIRE', KEYS[8], ARGV[6]) end
    if persisted >= persist then return strike() end
  end
  return say(active, 0, left, 0)
end
if mode == 'strike' or mode == 'exhausted' then
  if steps > 0 then return strike() end
  return say('ok', 0, 0, 0)
end

local result = nil
for k = 9, #KEYS do
  local key, at = KEYS[k], 8 + 2 * steps + 5 * (k - 9)
  local member, window, max = ARGV[at + 1], tonumber(ARGV[at + 2]), tonumber(ARGV[at + 3])
  local onHit, protect = ARGV[at + 4], ARGV[at + 5]
  redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)

  if mode == 'failure' then
    redis.call('ZADD', key, now, member)
    redis.call('PEXPIRE', key, window)
    if redis.call('ZCARD', key) >= max then
      redis.call('DEL', key)
      if onHit == 'protect' then
        redis.call('SET', KEYS[3], 1, 'PX', protect)
        result = result or say('protect', 1, 0, 0)
      elseif steps > 0 and not active and (not result or result[1] == 'protect') then
        result = strike()
      end
    end
  elseif not redis.call('ZSCORE', key, member) then
    if redis.call('ZCARD', key) < max then
      redis.call('ZADD', key, now, member)
      redis.call('PEXPIRE', key, window)
    elseif onHit == 'protect' then
      redis.call('SET', KEYS[3], 1, 'PX', protect)
    elseif onHit == 'wait' then
      local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
      return say('limited', 0, tonumber(oldest[2]) + window - now, 0)
    else
      -- Free one slot, so whoever waits as told gets another go.
      redis.call('ZREMRANGEBYRANK', key, 0, 0)
      return strike()
    end
  end
end
return result or say('ok', 0, 0, 0)
`;

const PUT = `if ARGV[1] == '' then redis.call('SET', KEYS[1], 1)
else redis.call('SET', KEYS[1], 1, 'PX', ARGV[1]) end
return 1`;

// ARGV: intent, ttl
const CREATE = `redis.call('DEL', KEYS[1])
redis.call('HSET', KEYS[1], 'intent', ARGV[1], 'tries', 0)
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return 1`;

// Never brings back one that has expired.
const MARK = `if redis.call('EXISTS', KEYS[1]) == 1 then redis.call('HSET', KEYS[1], 'issued', 1) end
return 1`;

// ARGV: intent, max tries
const TRY = `local intent = redis.call('HGET', KEYS[1], 'intent')
if not intent then return {'missing', 0} end
if intent ~= ARGV[1] then return {'changed', 0} end
local tries, max = redis.call('HINCRBY', KEYS[1], 'tries', 1), tonumber(ARGV[2])
if tries > max then return {'exhausted', 0} end
return {'ok', tries == max and 1 or 0, redis.call('HEXISTS', KEYS[1], 'issued')}`;

// KEYS: challenge, grant. ARGV: grant ms
const PASS = `${NOW}
local intent = redis.call('HGET', KEYS[1], 'intent')
if not intent then return 0 end
redis.call('DEL', KEYS[1], KEYS[2])
redis.call('HSET', KEYS[2], 'intent', intent, 'at', string.format('%.0f', now))
redis.call('PEXPIRE', KEYS[2], ARGV[1])
return 1`;

const AGE = `${NOW}
local g = redis.call('HMGET', KEYS[1], 'intent', 'at')
if g[1] ~= ARGV[1] then return -1 end
return math.max(0, now - tonumber(g[2]))`;

const REDEEM = `${NOW}
local g = redis.call('HMGET', KEYS[1], 'intent', 'at')
if g[1] ~= ARGV[1] or now - tonumber(g[2]) >= tonumber(ARGV[2]) then return 0 end
return redis.call('DEL', KEYS[1])`;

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
      await run(`return redis.call('DEL', unpack(KEYS))`, keys, []);
    },
    async uncount({ key, member }) {
      await run(`return redis.call('ZREM', KEYS[1], ARGV[1])`, [key], [member]);
    },
    async createChallenge({ key, intentHash, ttlMs }) {
      await run(CREATE, [key], [intentHash, String(ttlMs)]);
    },
    async markIssued({ key }) {
      await run(MARK, [key], []);
    },
    async challengeIntent({ key }) {
      const intent = await run(`return redis.call('HGET', KEYS[1], 'intent')`, [key], []);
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
    async grantAge({ key, intentHash }) {
      const age = Number(await run(AGE, [key], [intentHash]));
      return age < 0 ? null : age;
    },
    async redeemGrant({ key, intentHash, maxAgeMs }) {
      return Number(await run(REDEEM, [key], [intentHash, String(maxAgeMs)])) === 1;
    },
  };
}

const shas = new Map<string, string>();

/** Sends only the script's hash, and the full script if Redis hasn't seen it. */
async function cached({
  script,
  bySha,
  full,
}: {
  readonly script: string;
  readonly bySha: (sha: string) => Promise<unknown>;
  readonly full: () => Promise<unknown>;
}) {
  let sha = shas.get(script);
  if (!sha) shas.set(script, (sha = createHash('sha1').update(script).digest('hex')));
  try {
    return await bySha(sha);
  } catch (error) {
    if (error instanceof Error && error.message.includes('NOSCRIPT')) return full();
    throw error;
  }
}

/* eslint-disable no-restricted-syntax -- these two describe other people's clients */
/** The part of ioredis this adapter uses. */
export interface IoredisLike {
  eval(script: string, numKeys: number, ...args: string[]): Promise<unknown>;
  evalsha(sha: string, numKeys: number, ...args: string[]): Promise<unknown>;
}
/** The part of node-redis (the "redis" package) this adapter uses. */
export interface NodeRedisLike {
  eval(script: string, options: { keys: string[]; arguments: string[] }): Promise<unknown>;
  evalSha(sha: string, options: { keys: string[]; arguments: string[] }): Promise<unknown>;
}
/* eslint-enable no-restricted-syntax */

/** Adapter for ioredis. */
export const fromIoredis =
  ({ client }: { readonly client: IoredisLike }): RedisEval =>
  ({ script, keys, args }) =>
    cached({
      script,
      bySha: (sha) => client.evalsha(sha, keys.length, ...keys, ...args),
      full: () => client.eval(script, keys.length, ...keys, ...args),
    });

/** Adapter for node-redis (the "redis" package). */
export const fromNodeRedis =
  ({ client }: { readonly client: NodeRedisLike }): RedisEval =>
  ({ script, keys, args }) =>
    cached({
      script,
      bySha: (sha) => client.evalSha(sha, { keys: [...keys], arguments: [...args] }),
      full: () => client.eval(script, { keys: [...keys], arguments: [...args] }),
    });
