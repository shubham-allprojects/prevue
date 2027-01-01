import { createServer, type Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { safeHttpGet } from './safe-http.js';

describe('safeHttpGet', () => {
  let server: Server;
  let port: number;

  beforeAll(async () => {
    server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('ok');
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });

  it('connects to legitimate localhost targets', async () => {
    const controller = new AbortController();
    const response = await safeHttpGet(`http://127.0.0.1:${port}/health`, {
      signal: controller.signal,
      headers: { accept: 'text/plain' },
    });
    expect(response.status).toBe(200);
    expect(response.body.toString('utf8')).toBe('ok');
  });

  it('stops reading a response after the configured byte limit', async () => {
    const oversized = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('abcdefghij');
    });
    await new Promise<void>((resolve) => {
      oversized.listen(0, '127.0.0.1', () => resolve());
    });
    const oversizedPort = (oversized.address() as AddressInfo).port;
    try {
      const controller = new AbortController();
      const response = await safeHttpGet(`http://127.0.0.1:${oversizedPort}/large`, {
        signal: controller.signal,
        headers: { accept: 'text/plain' },
        maxBytes: 4,
      });
      expect(response.body.byteLength).toBe(5);
      expect(response.body.toString('utf8')).toBe('abcde');
    } finally {
      await new Promise<void>((resolve, reject) => {
        oversized.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it('rejects a public hostname that resolves to a loopback address at connect time', async () => {
    const controller = new AbortController();
    await expect(
      safeHttpGet(`http://localtest.me:${port}/`, {
        signal: controller.signal,
        headers: { accept: 'text/plain' },
      }),
    ).rejects.toThrow('URL must not target a private or reserved address.');
  });
});
