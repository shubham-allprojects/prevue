import { createServer, request, type Server } from 'node:http';
import { AddressInfo, connect } from 'node:net';
import { startSsrfProxy, type SsrfProxy } from './ssrf-proxy.js';

describe('startSsrfProxy', () => {
  let fixture: Server;
  let fixturePort: number;

  beforeAll(async () => {
    fixture = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('fixture');
    });
    await new Promise<void>((resolve) => {
      fixture.listen(0, '127.0.0.1', () => resolve());
    });
    fixturePort = (fixture.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      fixture.close((error) => (error ? reject(error) : resolve()));
    });
  });

  it('forwards legitimate localhost scan traffic', async () => {
    const origin = `http://127.0.0.1:${fixturePort}`;
    const proxy = await startSsrfProxy(origin);
    try {
      const response = await proxyGet(proxy, `${origin}/`);
      expect(response.status).toBe(200);
      expect(response.body).toBe('fixture');
    } finally {
      await proxy.close();
    }
  });

  it('blocks local scan traffic to other loopback ports', async () => {
    const other = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('other-port');
    });
    await new Promise<void>((resolve) => {
      other.listen(0, '127.0.0.1', () => resolve());
    });
    const otherPort = (other.address() as AddressInfo).port;
    const origin = `http://127.0.0.1:${fixturePort}`;
    const proxy = await startSsrfProxy(origin);
    try {
      const blocked = await proxyGet(proxy, `http://127.0.0.1:${otherPort}/`);
      expect(blocked.status).toBe(403);
      const localhostBlocked = await proxyGet(proxy, `http://localhost:${otherPort}/`);
      expect(localhostBlocked.status).toBe(403);
      const mappedBlocked = await proxyGet(proxy, `http://[::ffff:127.0.0.1]:${otherPort}/`);
      expect(mappedBlocked.status).toBe(403);
      const samePort = await proxyGet(proxy, `${origin}/`);
      expect(samePort.status).toBe(200);
    } finally {
      await proxy.close();
      await new Promise<void>((resolve, reject) => {
        other.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it('blocks CONNECT tunnels to other loopback ports during a local scan', async () => {
    const other = createServer((_req, res) => {
      res.writeHead(200);
      res.end('other-connect');
    });
    await new Promise<void>((resolve) => {
      other.listen(0, '127.0.0.1', () => resolve());
    });
    const otherPort = (other.address() as AddressInfo).port;
    const origin = `https://127.0.0.1:${fixturePort}`;
    const proxy = await startSsrfProxy(origin);
    try {
      await expect(proxyConnect(proxy, `127.0.0.1:${fixturePort}`)).resolves.toBe(200);
      await expect(proxyConnect(proxy, `127.0.0.1:${otherPort}`)).resolves.toBe(403);
      await expect(proxyConnect(proxy, `[::1]:${fixturePort}`)).resolves.toBe(403);
      await expect(proxyConnect(proxy, `[::ffff:127.0.0.1]:${fixturePort}`)).resolves.toBe(403);
    } finally {
      await proxy.close();
      await new Promise<void>((resolve, reject) => {
        other.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it('blocks loopback destinations when the scan origin is public', async () => {
    const proxy = await startSsrfProxy('https://example.com');
    try {
      const response = await proxyGet(proxy, `http://127.0.0.1:${fixturePort}/`);
      expect(response.status).toBe(403);
      const mapped = await proxyGet(proxy, `http://[::ffff:127.0.0.1]:${fixturePort}/`);
      expect(mapped.status).toBe(403);
    } finally {
      await proxy.close();
    }
  });

  it('closes upstream connections when the proxy shuts down', async () => {
    const hangServer = createServer(() => undefined);
    await new Promise<void>((resolve) => {
      hangServer.listen(0, '127.0.0.1', () => resolve());
    });
    const hangPort = (hangServer.address() as AddressInfo).port;
    const origin = `http://127.0.0.1:${hangPort}`;
    const proxy = await startSsrfProxy(origin);
    const pending = proxyGet(proxy, `${origin}/hang`).catch(() => ({ status: 0, body: '' }));
    await delay(50);
    await proxy.close();
    await pending;
    await new Promise<void>((resolve, reject) => {
      hangServer.close((error) => (error ? reject(error) : resolve()));
    });
  });

  it('does not add listeners each time an upstream connection is reused', async () => {
    const origin = `http://127.0.0.1:${fixturePort}`;
    const warnings: Error[] = [];
    const onWarning = (warning: Error): void => void warnings.push(warning);
    process.on('warning', onWarning);
    const connections = new Set<unknown>();
    const onConnection = (socket: unknown): void => void connections.add(socket);
    fixture.on('connection', onConnection);
    const proxy = await startSsrfProxy(origin);
    try {
      for (let count = 0; count < 15; count += 1) {
        expect((await proxyGet(proxy, `${origin}/`)).status).toBe(200);
      }
      await delay(50);
      expect(connections.size).toBeLessThan(15);
      expect(warnings).toEqual([]);
    } finally {
      await proxy.close();
      process.off('warning', onWarning);
      fixture.off('connection', onConnection);
    }
  });

  it('blocks a public hostname that resolves to loopback at connect time', async () => {
    const proxy = await startSsrfProxy(`http://localtest.me:${fixturePort}`);
    try {
      const response = await proxyGet(proxy, `http://localtest.me:${fixturePort}/`);
      expect(response.status).toBe(403);
    } finally {
      await proxy.close();
    }
  });
});

function proxyGet(proxy: SsrfProxy, targetUrl: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port: proxy.port,
        path: targetUrl,
        method: 'GET',
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

function proxyConnect(proxy: SsrfProxy, authority: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port: proxy.port }, () => {
      socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`);
    });
    const chunks: Buffer[] = [];
    socket.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.includes('\r\n\r\n')) {
        return;
      }
      const status = Number(text.split(' ')[1] ?? '0');
      socket.destroy();
      resolve(status);
    });
    socket.on('error', reject);
    socket.setTimeout(5000, () => {
      socket.destroy();
      reject(new Error('CONNECT proxy request timed out.'));
    });
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
