import { staysCorrect } from './correct.js';
import { startCluster, startRedis } from './redis.js';

staysCorrect('one Redis', async () => {
  const server = await startRedis();
  return {
    target: { kind: 'redis', ports: [server.port], cluster: false },
    stop: () => server.stop(),
  };
});
staysCorrect('a Redis Cluster', async () => {
  const cluster = await startCluster();
  return {
    target: { kind: 'redis', ports: cluster.servers.map((s) => s.port), cluster: true },
    stop: () => cluster.stop(),
  };
});
