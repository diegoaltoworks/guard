/** Redis servers that the tests own, so they can pause, kill and restart them. Never points at anybody else's. */
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Redis } from 'ioredis';

const BINARY = process.env.REDIS_SERVER ?? 'redis-server';

export interface Server {
  readonly port: number;
  /** For setting up and looking inside. The guard under test has its own connection. */
  readonly admin: Redis;
  pause(): void;
  resume(): void;
  /** As a crash would: no goodbye, nothing flushed. */
  kill(): Promise<void>;
  restart(): Promise<void>;
  stop(): Promise<void>;
}

const running = new Set<ChildProcess>();
process.on('exit', () => running.forEach((child) => child.kill('SIGKILL')));

export async function until(what: string, check: () => Promise<boolean>, ms = 20_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check().catch(() => false)) return;
    await sleep(50);
  }
  throw new Error(`Gave up waiting for ${what}`);
}

const free = (port: number) =>
  new Promise<boolean>((done) => {
    const probe = createServer().once('error', () => done(false));
    probe.listen(port, '127.0.0.1', () => probe.close(() => done(true)));
  });
/** Redis Cluster also listens 10000 above, so both must be free. */
async function freePort(): Promise<number> {
  for (;;) {
    const port = 20_000 + Math.floor(Math.random() * 12_000);
    if ((await free(port)) && (await free(port + 10_000))) return port;
  }
}

export async function startRedis(...settings: readonly string[]): Promise<Server> {
  const port = await freePort();
  const dir = mkdtempSync(join(tmpdir(), 'guard-stress-'));
  let child: ChildProcess;
  const admin = new Redis({ port, host: '127.0.0.1', lazyConnect: true, retryStrategy: () => 50 });
  admin.on('error', () => undefined);

  const start = async () => {
    child = spawn(
      BINARY,
      [
        '--port',
        String(port),
        '--bind',
        '127.0.0.1',
        '--dir',
        dir,
        '--save',
        '',
        '--maxmemory-policy',
        'noeviction',
        '--repl-diskless-sync-delay',
        '0',
        ...settings,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    running.add(child);
    let output = '';
    const keep = (text: Buffer) => void (output = (output + String(text)).slice(-2_000));
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    const failed = new Promise<never>((_, reject) => {
      child.once('error', () =>
        reject(
          new Error(
            `Can't run "${BINARY}". Install Redis 7 or later, or set REDIS_SERVER to its path.`,
          ),
        ),
      );
      // On close, not exit, because by then all of its output has arrived.
      child.once('close', () =>
        reject(new Error(`Redis stopped while starting, with: ${settings.join(' ')}\n${output}`)),
      );
    });
    failed.catch(() => undefined);
    if (admin.status === 'wait') admin.connect().catch(() => undefined);
    try {
      await Promise.race([
        failed,
        until('Redis to start', async () => (await admin.ping()) === 'PONG'),
      ]);
    } catch (error) {
      admin.disconnect();
      await kill();
      throw error;
    }
  };
  const kill = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const gone = new Promise((done) => child.once('exit', done));
    child.kill('SIGKILL');
    await gone;
    running.delete(child);
  };
  await start();
  return {
    port,
    admin,
    pause: () => void child.kill('SIGSTOP'),
    resume: () => void child.kill('SIGCONT'),
    kill,
    restart: start,
    async stop() {
      admin.disconnect();
      await kill();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Newer versions start no cluster without TLS unless told to, and older ones refuse a setting they don't know. */
async function findClusterSettings(): Promise<readonly string[]> {
  const name = 'cluster-bus-port-protected-mode';
  const server = await startRedis();
  try {
    const known = await server.admin.config('GET', name);
    // These listen on this machine only, and are gone when the test ends.
    return Array.isArray(known) && known.length > 0 ? [`--${name}`, 'no'] : [];
  } finally {
    await server.stop();
  }
}

/** Three primaries, each with a replica that takes over by itself. */
export async function startCluster() {
  const extra = await findClusterSettings();
  const starting = await Promise.allSettled(
    Array.from({ length: 6 }, () =>
      startRedis('--cluster-enabled', 'yes', '--cluster-node-timeout', '1000', ...extra),
    ),
  );
  const servers = starting.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []));
  const failed = starting.find((s) => s.status === 'rejected');
  if (failed) {
    await Promise.all(servers.map((s) => s.stop()));
    throw failed.reason;
  }
  const [first, ...others] = servers;
  if (!first) throw new Error('No servers');
  const primaries = servers.slice(0, 3);
  await Promise.all(
    primaries.map((s, i) =>
      s.admin.call(
        'CLUSTER',
        'ADDSLOTSRANGE',
        Math.ceil((i * 16_384) / 3),
        Math.ceil(((i + 1) * 16_384) / 3) - 1,
      ),
    ),
  );
  // Without this, two nodes can claim the same epoch and take a while to agree.
  await Promise.all(servers.map((s, i) => s.admin.call('CLUSTER', 'SET-CONFIG-EPOCH', i + 1)));
  for (const s of others) await first.admin.call('CLUSTER', 'MEET', '127.0.0.1', s.port);
  const ids = await Promise.all(
    primaries.map(async (s) => String(await s.admin.call('CLUSTER', 'MYID'))),
  );
  await Promise.all(
    servers.slice(3).map(async (s, i) => {
      const id = ids[i] ?? '';
      await until('the nodes to meet', async () =>
        String(await s.admin.call('CLUSTER', 'NODES')).includes(id),
      );
      await until(
        'a replica to follow',
        async () => (await s.admin.call('CLUSTER', 'REPLICATE', id)) === 'OK',
      );
    }),
  );
  const ready = (nodes: readonly Server[]) =>
    until('the cluster to be ready', async () => {
      const infos = await Promise.all(nodes.map((s) => s.admin.call('CLUSTER', 'INFO')));
      return infos.every((info) => String(info).includes('cluster_state:ok'));
    });
  await ready(servers);
  await until('the replicas to sync', async () =>
    (await Promise.all(servers.slice(3).map((s) => s.admin.info('replication')))).every((info) =>
      info.includes('master_link_status:up'),
    ),
  );
  return { servers, primaries, ready, stop: () => Promise.all(servers.map((s) => s.stop())) };
}
