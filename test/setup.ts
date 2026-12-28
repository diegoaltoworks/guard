/** What the guard's own tests share: the stores to run on, and a guard whose codes can be read. */
import { randomUUID } from 'node:crypto';
import { after, describe } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Redis } from 'ioredis';
import { localIssuer } from '../src/adapters/local-issuer.js';
import { memoryStorage } from '../src/adapters/memory.js';
import { fromIoredis, redisStorage } from '../src/adapters/redis.js';
import { createGuard } from '../src/index.js';
import type {
  Challenge,
  GuardEvent,
  IssuedChallenge,
  StoragePort,
  Strategy,
} from '../src/index.js';
import { redisUrl } from './redis-url.js';
import { visitors } from './visitors.js';

export const secret = 'test-secret-test-secret-test-secret';
export const base = { signals: { ip: '1.1.1.1' }, resource: 'order', subject: 'r1' };
export const { signals, ...what } = base;
/** High enough to stay out of the way. */
export const limits = [{ per: 'ip', max: 100, window: '1m' }] as const;
export const wrong = (code: string) => (code === '000000' ? '000001' : '000000');

/** Memory whose clock moves only when it is told to. */
export function memoryWithClock() {
  let time = 1e12;
  return {
    storage: memoryStorage({ now: () => time }),
    pass: async (ms: number) => void (time += ms),
  };
}

export interface Store {
  readonly storage: StoragePort;
  /** Lets time pass, for the store. */
  readonly pass: (ms: number) => Promise<unknown>;
}

/** Runs the tests on memory, and on Redis too if REDIS_URL is set. */
export function onEachStore(tests: (store: Store) => void) {
  describe('memory', () => tests(memoryWithClock()));
  const url = redisUrl;
  if (!url) return;
  describe('redis', () => {
    const client = new Redis(url);
    after(() => client.disconnect());
    tests({ storage: redisStorage({ run: fromIoredis({ client }) }), pass: (ms) => sleep(ms) });
  });
}

export type Draft = Omit<Strategy, 'level' | 'challenge'> & {
  level?: Strategy['level'];
  challenge?: Partial<Challenge>;
};

/** Sensitive if it has a challenge, unless it says otherwise. */
export function setup<S extends string>(
  storage: StoragePort,
  drafts: Record<S, Draft>,
  recipient: (c: IssuedChallenge) => string | undefined = () => 'a@example.com',
) {
  const sent: { to: string; code: string; id: string }[] = [];
  const by = localIssuer({
    secret,
    send: async ({ code, challenge }) => {
      const to = recipient(challenge);
      if (to) sent.push({ to, code, id: challenge.id });
      return to !== undefined;
    },
  });
  const strategies = Object.fromEntries(
    Object.entries<Draft>(drafts).map(([name, d]) => [
      name,
      {
        level: d.challenge ? 'sensitive' : 'open',
        ...d,
        challenge: d.challenge && { by, ...d.challenge },
      },
    ]),
  ) as Record<S, Strategy>;
  const events: GuardEvent[] = [];
  const guard = createGuard({
    storage,
    secret,
    strategies,
    prefix: randomUUID(),
    onEvent: ({ event }) => void events.push(event),
  });
  return {
    guard: visitors(guard),
    raw: guard,
    sent,
    events,
    details: () => events.filter((e) => !e.step).map((e) => e.detail),
  };
}
