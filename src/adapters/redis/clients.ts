/** Runs the scripts through ioredis or node-redis. */
import { createHash } from 'node:crypto';

/** Runs a Lua script. Adapt any Redis client to this shape. */
export type RedisEval = (call: {
  readonly script: string;
  readonly keys: readonly string[];
  readonly args: readonly string[];
}) => Promise<unknown>;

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
