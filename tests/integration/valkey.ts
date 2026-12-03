/** Starts a throwaway real Valkey server for a test file (no persistence). Local: Ubuntu valkey-server; CI: the pinned service container. */
import { spawn, type ChildProcess } from 'node:child_process';
import { createConnection } from 'node:net';

export async function startValkey(): Promise<{ url: string; stop: () => Promise<void>; kill: () => Promise<void> }> {
  if (process.env.TEST_VALKEY_URL) {
    // CI service container: shared, so each test file uses its own key prefix (tenant ids are per file).
    return { url: process.env.TEST_VALKEY_URL, stop: async () => undefined, kill: async () => { throw new Error('cannot kill the CI service container'); } };
  }
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child: ChildProcess = spawn('valkey-server', ['--port', String(port), '--save', '', '--appendonly', 'no', '--maxmemory-policy', 'noeviction'], { stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    if (await new Promise<boolean>((r) => createConnection(port, '127.0.0.1').on('connect', function () { this.end(); r(true); }).on('error', () => r(false)))) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const kill = async () => {
    if (child.exitCode !== null) return;
    child.kill('SIGKILL');
    await new Promise((r) => child.once('exit', r));
  };
  return { url: `redis://127.0.0.1:${port}`, stop: kill, kill };
}

/**
 * A TCP relay in front of a Valkey server that the test can cut mid-flight (stands in for the store dying), the same way locally and in CI
 * where the store is a shared service container.
 */
export async function startCuttableRelay(targetUrl: string): Promise<{ url: string; cut: () => Promise<void>; stall: () => void }> {
  const { createServer, connect } = await import('node:net');
  const target = new URL(targetUrl);
  const sockets = new Set<import('node:net').Socket>();
  let stalled = false;
  const server = createServer((client) => {
    const upstream = connect(Number(target.port || 6379), target.hostname);
    for (const s of [client, upstream]) {
      sockets.add(s);
      s.on('close', () => sockets.delete(s));
      s.on('error', () => undefined);
    }
    // A stalled relay keeps both connections open but delivers nothing: the store "hangs" instead of failing (black hole).
    client.on('data', (d) => void (!stalled && upstream.write(d)));
    upstream.on('data', (d) => void (!stalled && client.write(d)));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as import('node:net').AddressInfo).port;
  return {
    url: `redis://127.0.0.1:${port}`,
    cut: async () => {
      for (const s of sockets) s.destroy();
      await new Promise((r) => server.close(r));
    },
    stall: () => {
      stalled = true;
    },
  };
}
