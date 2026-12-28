/** The Lua scripts. Each one runs whole, with nothing in between. */
const NOW = `local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
`;

// KEYS: ban, block, protect, strikes, wait, challenge, ignored, persisted, windows...
// ARGV: mode, memory, burst, burst window, persist, persist window, jump step, step count, (kind, ms)...,
//       then for each window: member, window, max, onHit, protect ms
// The rules of ../shared/rows/judge.ts, in Lua. Change both together.
export const JUDGE = `${NOW}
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
  elseif redis.call('ZSCORE', key, member) or redis.call('ZCARD', key) < max then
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
return result or say('ok', 0, 0, 0)
`;

export const PUT = `if ARGV[1] == '' then redis.call('SET', KEYS[1], 1)
else redis.call('SET', KEYS[1], 1, 'PX', ARGV[1]) end
return 1`;

// ARGV: intent, ttl
export const CREATE = `redis.call('DEL', KEYS[1])
redis.call('HSET', KEYS[1], 'intent', ARGV[1], 'tries', 0)
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return 1`;

// Never brings back one that has expired.
export const MARK = `if redis.call('EXISTS', KEYS[1]) == 1 then redis.call('HSET', KEYS[1], 'issued', 1) end
return 1`;

// ARGV: intent, max tries
export const TRY = `local intent = redis.call('HGET', KEYS[1], 'intent')
if not intent then return {'missing', 0} end
if intent ~= ARGV[1] then return {'changed', 0} end
local tries, max = tonumber(redis.call('HGET', KEYS[1], 'tries')) + 1, tonumber(ARGV[2])
if tries > max then return {'exhausted', 0} end
redis.call('HSET', KEYS[1], 'tries', tries)
return {'ok', tries == max and 1 or 0, redis.call('HEXISTS', KEYS[1], 'issued')}`;

// KEYS: challenge, grant. ARGV: grant ms
export const PASS = `${NOW}
local intent = redis.call('HGET', KEYS[1], 'intent')
if not intent then return 0 end
redis.call('DEL', KEYS[1], KEYS[2])
redis.call('HSET', KEYS[2], 'intent', intent, 'at', string.format('%.0f', now))
redis.call('PEXPIRE', KEYS[2], ARGV[1])
return 1`;

// ARGV: intent, ttl
export const GRANT = `${NOW}
redis.call('HSET', KEYS[1], 'intent', ARGV[1], 'at', string.format('%.0f', now))
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return 1`;

export const AGE = `${NOW}
local g = redis.call('HMGET', KEYS[1], 'intent', 'at')
if g[1] ~= ARGV[1] then return -1 end
return math.max(0, now - tonumber(g[2]))`;

export const REDEEM = `${NOW}
local g = redis.call('HMGET', KEYS[1], 'intent', 'at')
if g[1] ~= ARGV[1] or now - tonumber(g[2]) >= tonumber(ARGV[2]) then return 0 end
return redis.call('DEL', KEYS[1])`;

export const REMOVE = `return redis.call('DEL', unpack(KEYS))`;
export const UNCOUNT = `return redis.call('ZREM', KEYS[1], ARGV[1])`;
export const INTENT = `return redis.call('HGET', KEYS[1], 'intent')`;
