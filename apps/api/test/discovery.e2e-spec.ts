import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { DiscoveryService } from '../src/discovery/discovery.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { ScansService } from '../src/scans/scans.service.js';

type DiscoveryBody = {
  id: string;
  applicationId: string;
  status: string;
  failureReason: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  routes: Array<{ url: string; httpStatus: number | null; title: string | null }>;
  elements: Array<{ role: string | null; selectorHint: string | null }>;
};

describe('Discovery (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let discoveryService: DiscoveryService;
  let scansService: ScansService;
  let server: Server;
  let origin: string;
  const createdApplicationIds: string[] = [];

  beforeAll(async () => {
    server = createServer(handleFixtureRequest);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address() as AddressInfo;
    origin = `http://127.0.0.1:${address.port}`;

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    discoveryService = app.get(DiscoveryService);
    scansService = app.get(ScansService);
  });

  afterEach(async () => {
    const ids = createdApplicationIds.splice(0, createdApplicationIds.length);
    if (ids.length === 0) {
      return;
    }

    const scans = await prisma.scan.findMany({
      where: { targetApplicationId: { in: ids } },
    });
    for (const scan of scans) {
      if (scan.status === 'queued' || scan.status === 'running' || scan.status === 'paused') {
        await scansService.cancel(scan.id).catch(() => undefined);
      }
    }

    await prisma.scan.deleteMany({
      where: { targetApplicationId: { in: ids } },
    });
    await prisma.targetApplication.deleteMany({
      where: { id: { in: ids } },
    });
  });

  afterAll(async () => {
    await app.close();
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });

  it('discovers same-origin routes and interactive elements', async () => {
    const applicationId = await createApplication(origin);
    const started = await request(app.getHttpServer())
      .post('/discovery')
      .send({ applicationId, maxPages: 10, maxDepth: 2 })
      .expect(201);

    const finished = await waitForDiscovery((started.body as DiscoveryBody).id);
    expect(finished.status).toBe('completed');
    expect(finished.startedAt).not.toBeNull();
    expect(finished.finishedAt).not.toBeNull();
    expect(discoveryService.isBrowserOpen()).toBe(false);

    const routeUrls = finished.routes.map((route) => route.url);
    expect(routeUrls).toEqual(expect.arrayContaining([origin, `${origin}/about`]));
    expect(routeUrls.some((url) => url.includes('example.com'))).toBe(false);
    expect(new Set(routeUrls).size).toBe(routeUrls.length);

    const roles = finished.elements.map((element) => element.role);
    expect(roles).toEqual(
      expect.arrayContaining(['button', 'link', 'form', 'input', 'select', 'textarea']),
    );

    const persistedRoutes = await prisma.discoveredRoute.findMany({
      where: { scanId: finished.id },
    });
    const persistedElements = await prisma.discoveredElement.findMany({
      where: { scanId: finished.id },
    });
    expect(persistedRoutes).toHaveLength(finished.routes.length);
    expect(persistedElements.length).toBeGreaterThan(0);
    expect(new Set(persistedElements.map((element) => `${element.routeId}:${element.role}:${element.selectorHint}`)).size).toBe(
      persistedElements.length,
    );
  });

  it('does not duplicate routes when the same application is discovered again', async () => {
    const applicationId = await createApplication(`${origin}/dup`);
    const first = await runDiscovery(applicationId);
    const second = await runDiscovery(applicationId);

    expect(first.status).toBe('completed');
    expect(second.status).toBe('completed');
    expect(new Set(first.routes.map((route) => route.url)).size).toBe(first.routes.length);
    expect(new Set(second.routes.map((route) => route.url)).size).toBe(second.routes.length);
    expect(second.routes.map((route) => route.url)).toEqual(
      expect.arrayContaining(first.routes.map((route) => route.url)),
    );
  });

  it('fails unreachable targets and navigation timeouts, then closes the browser', async () => {
    const unreachableId = await createApplication('http://127.0.0.1:1');
    const unreachable = await runDiscovery(unreachableId, { navigationTimeoutMs: 2000 });
    expect(unreachable.status).toBe('failed');
    expect(unreachable.failureReason).toBeTruthy();
    expect(discoveryService.isBrowserOpen()).toBe(false);

    const timeoutId = await createApplication(`${origin}/slow`);
    const timedOut = await runDiscovery(timeoutId, { navigationTimeoutMs: 1000 });
    expect(timedOut.status).toBe('failed');
    expect(timedOut.failureReason?.toLowerCase()).toContain('timeout');
    expect(discoveryService.isBrowserOpen()).toBe(false);
  });

  it('cancels an in-progress discovery and closes the browser', async () => {
    const applicationId = await createApplication(`${origin}/slow`);
    const started = await request(app.getHttpServer())
      .post('/discovery')
      .send({ applicationId, navigationTimeoutMs: 15000, executionTimeoutMs: 20000 })
      .expect(201);

    const scanId = (started.body as DiscoveryBody).id;
    await waitForStatus(scanId, ['running', 'queued']);

    const cancelled = await request(app.getHttpServer())
      .post(`/discovery/${scanId}/cancel`)
      .expect(201);

    expect((cancelled.body as DiscoveryBody).status).toBe('cancelled');
    expect(discoveryService.isBrowserOpen()).toBe(false);
  });

  async function createApplication(baseUrl: string): Promise<string> {
    const created = await request(app.getHttpServer())
      .post('/applications')
      .send({
        name: `Discovery ${randomUUID()}`,
        baseUrl,
      })
      .expect(201);
    const id = (created.body as { id: string }).id;
    createdApplicationIds.push(id);
    return id;
  }

  async function runDiscovery(
    applicationId: string,
    overrides: Record<string, number> = {},
  ): Promise<DiscoveryBody> {
    const started = await request(app.getHttpServer())
      .post('/discovery')
      .send({ applicationId, ...overrides })
      .expect(201);
    return waitForDiscovery((started.body as DiscoveryBody).id);
  }

  async function waitForDiscovery(id: string): Promise<DiscoveryBody> {
    const deadline = Date.now() + 120000;
    while (Date.now() < deadline) {
      const response = await request(app.getHttpServer()).get(`/discovery/${id}`).expect(200);
      const body = response.body as DiscoveryBody;
      if (body.status === 'completed' || body.status === 'failed' || body.status === 'cancelled') {
        return body;
      }
      await delay(150);
    }
    throw new Error(`Discovery ${id} did not finish in time.`);
  }

  async function waitForStatus(id: string, statuses: string[]): Promise<void> {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      const response = await request(app.getHttpServer()).get(`/discovery/${id}`).expect(200);
      if (statuses.includes((response.body as DiscoveryBody).status)) {
        return;
      }
      await delay(50);
    }
    throw new Error(`Discovery ${id} did not reach ${statuses.join(', ')}.`);
  }
});

function handleFixtureRequest(req: IncomingMessage, res: ServerResponse): void {
  const url = req.url ?? '/';
  if (url.startsWith('/slow')) {
    setTimeout(() => {
      sendHtml(res, '<html><head><title>Slow</title></head><body>slow</body></html>');
    }, 4000);
    return;
  }

  if (url.startsWith('/about')) {
    sendHtml(
      res,
      `<html><head><title>About</title></head><body><a href="/">Home</a></body></html>`,
    );
    return;
  }

  if (url.startsWith('/dup')) {
    sendHtml(
      res,
      `<html><head><title>Dup</title></head><body>
        <a href="/dup">Again</a>
        <a href="/dup">Again</a>
        <button>Save</button>
        <button>Save</button>
      </body></html>`,
    );
    return;
  }

  sendHtml(
    res,
    `<html>
      <head><title>Fixture</title></head>
      <body>
        <a href="/about">About</a>
        <a href="/about">About again</a>
        <a href="https://example.com/out">External</a>
        <button id="save">Save</button>
        <form action="/about"><input name="email" /><select name="plan"><option>Free</option></select><textarea name="notes"></textarea></form>
      </body>
    </html>`,
  );
}

function sendHtml(res: ServerResponse, html: string): void {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(html);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
