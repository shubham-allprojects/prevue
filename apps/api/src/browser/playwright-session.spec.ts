import { createServer, type Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { PlaywrightSession } from './playwright-session.js';

describe('PlaywrightSession proxy lifecycle', () => {
  let server: Server;
  let origin: string;

  beforeAll(async () => {
    server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<html><body><h1>Proxy lifecycle</h1></body></html>');
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });

  it('opens a localhost page through the validating proxy and closes cleanly', async () => {
    const session = new PlaywrightSession();
    const page = await session.open(origin, { remoteDebuggingPort: 9229 });
    await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 15000 });
    expect(await page.locator('h1').textContent()).toBe('Proxy lifecycle');
    const sameOrigin = await page.evaluate(async (target) => {
      const response = await fetch(target);
      return response.ok ? await response.text() : `blocked:${response.status}`;
    }, origin);
    expect(sameOrigin).toContain('Proxy lifecycle');
    await session.close();
    expect(session.isOpen()).toBe(false);
  });

  it('blocks Playwright requests to other loopback ports', async () => {
    const other = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('other-port');
    });
    await new Promise<void>((resolve) => {
      other.listen(0, '127.0.0.1', () => resolve());
    });
    const otherOrigin = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;
    const session = new PlaywrightSession();
    try {
      const page = await session.open(origin);
      await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 15000 });
      const blocked = await page.evaluate(async (target) => {
        try {
          const response = await fetch(target);
          return `status:${response.status}:${await response.text()}`;
        } catch (error) {
          return error instanceof Error ? error.message : 'blocked';
        }
      }, otherOrigin);
      expect(blocked).not.toContain('other-port');
      await expect(
        page.goto(otherOrigin, { waitUntil: 'domcontentloaded', timeout: 15000 }),
      ).rejects.toThrow();
    } finally {
      await session.close();
      await new Promise<void>((resolve, reject) => {
        other.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });
});
