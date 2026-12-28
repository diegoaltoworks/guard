/** Finds the port that a strategy names, or holds itself. */
import { randomUUID } from 'node:crypto';
import type { ChallengePort } from '../../ports/challenge.js';
import type { LimiterPort } from '../../ports/limiter.js';
import { withMethods } from '../../shared/typed.js';
import type { ExternalLimit, Strategy } from '../types.js';

export interface NamedPorts {
  readonly challenges: Readonly<Record<string, ChallengePort>>;
  readonly limiters: Readonly<Record<string, LimiterPort>>;
}

const own = <T>(record: Readonly<Record<string, T>>, name: string) =>
  Object.hasOwn(record, name) ? record[name] : undefined;

export const findChallenge = (by: unknown, { challenges }: NamedPorts) =>
  withMethods<ChallengePort>(typeof by === 'string' ? own(challenges, by) : by, 'issue', 'verify');

export const findLimiter = (limiter: unknown, { limiters }: NamedPorts) =>
  withMethods<LimiterPort>(typeof limiter === 'string' ? own(limiters, limiter) : limiter, 'count');

export function requireChallenge(strategy: Strategy, ports: NamedPorts): ChallengePort {
  const port = findChallenge(strategy.challenge?.by, ports);
  if (!port) throw new Error('There is no challenge port'); // a checked strategy always has one
  return port;
}

const ownIds = new WeakMap<LimiterPort, string>();

/** Names a limiter apart from its place in a strategy, which may change while a challenge is open. */
export function identifyLimiter({ limiter }: ExternalLimit, port: LimiterPort): string {
  const name = typeof limiter === 'string' ? limiter : '';
  if (typeof port.id === 'string' || name) return JSON.stringify([name, port.id]);
  const id = ownIds.get(port) ?? randomUUID();
  ownIds.set(port, id);
  return id;
}

export function requireLimiter(limit: ExternalLimit, ports: NamedPorts): LimiterPort {
  const port = findLimiter(limit.limiter, ports);
  if (!port) throw new Error('There is no limiter port'); // a checked strategy always has one
  return port;
}
