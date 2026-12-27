/** A wire to a database that can be cut or left hanging, without touching the database. */
import { connect, createServer } from 'node:net';
import type { AddressInfo, Socket } from 'node:net';

export async function startWire(to: { host: string; port: number }) {
  const open = new Set<Socket>();
  let state: 'up' | 'cut' | 'stuck' = 'up';
  const server = createServer((near) => {
    if (state === 'cut') return void near.destroy();
    const far = connect(to);
    for (const [a, b] of [
      [near, far],
      [far, near],
    ] as const) {
      open.add(a);
      a.on('data', (part) => {
        if (state === 'up') b.write(part);
      });
      a.on('error', () => undefined);
      a.on('close', () => {
        open.delete(a);
        b.destroy();
      });
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const drop = () => open.forEach((socket) => socket.destroy());
  return {
    port: (server.address() as AddressInfo).port,
    cut() {
      state = 'cut';
      drop();
    },
    /** Still connected, and nothing ever answers. */
    hang() {
      state = 'stuck';
    },
    mend() {
      drop();
      state = 'up';
    },
    async stop() {
      drop();
      await new Promise((done) => server.close(done));
    },
  };
}
