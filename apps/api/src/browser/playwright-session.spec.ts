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
    await session.close();
    expect(session.isOpen()).toBe(false);
  });
});
