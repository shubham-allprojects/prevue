import { createServer, type Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { TargetUrlValidationError } from '../applications/target-url.js';
import { resolveApiLimits } from './api-limits.js';
import { assertAllowedApiUrl, safeGet } from './safe-fetch.js';

describe('safeGet loopback origin pinning', () => {
  let allowed: Server;
  let blocked: Server;
  let allowedOrigin: string;
  let blockedOrigin: string;

  beforeAll(async () => {
    allowed = createServer((req, res) => {
      if (req.url === '/redirect-other-port') {
        res.writeHead(302, { location: `${blockedOrigin}/secret` });
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    });
    blocked = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"secret":true}');
    });
    await new Promise<void>((resolve) => {
      allowed.listen(0, '127.0.0.1', () => resolve());
    });
    await new Promise<void>((resolve) => {
      blocked.listen(0, '127.0.0.1', () => resolve());
    });
    allowedOrigin = `http://127.0.0.1:${(allowed.address() as AddressInfo).port}`;
    blockedOrigin = `http://127.0.0.1:${(blocked.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      allowed.close((error) => (error ? reject(error) : resolve()));
    });
    await new Promise<void>((resolve, reject) => {
      blocked.close((error) => (error ? reject(error) : resolve()));
    });
  });

  it('fetches the registered local origin and blocks other loopback ports', async () => {
    const origins = new Set([allowedOrigin]);
    const limits = resolveApiLimits();
    const response = await safeGet(`${allowedOrigin}/health`, origins, limits);
    expect(response.status).toBe(200);
    expect(response.body).toBe('{"ok":true}');
    await expect(assertAllowedApiUrl(`${blockedOrigin}/secret`, origins)).rejects.toBeInstanceOf(
      TargetUrlValidationError,
    );
    await expect(safeGet(`${blockedOrigin}/secret`, origins, limits)).rejects.toBeInstanceOf(
      TargetUrlValidationError,
    );
    await expect(
      assertAllowedApiUrl(`http://localhost:${new URL(allowedOrigin).port}/health`, origins),
    ).rejects.toBeInstanceOf(TargetUrlValidationError);
    await expect(
      assertAllowedApiUrl(`http://[::1]:${new URL(allowedOrigin).port}/health`, origins),
    ).rejects.toBeInstanceOf(TargetUrlValidationError);
    await expect(
      assertAllowedApiUrl(
        `http://[::ffff:127.0.0.1]:${new URL(blockedOrigin).port}/secret`,
        origins,
      ),
    ).rejects.toBeInstanceOf(TargetUrlValidationError);
  });

  it('blocks API redirects to another loopback port', async () => {
    const origins = new Set([allowedOrigin]);
    await expect(
      safeGet(`${allowedOrigin}/redirect-other-port`, origins, resolveApiLimits()),
    ).rejects.toBeInstanceOf(TargetUrlValidationError);
  });
});
