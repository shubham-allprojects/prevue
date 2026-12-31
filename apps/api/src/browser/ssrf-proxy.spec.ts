import { createServer, request, type Server } from 'node:http';
import { AddressInfo } from 'node:net';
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

  it('blocks loopback destinations when the scan origin is public', async () => {
    const proxy = await startSsrfProxy('https://example.com');
    try {
      const response = await proxyGet(proxy, `http://127.0.0.1:${fixturePort}/`);
      expect(response.status).toBe(403);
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

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
