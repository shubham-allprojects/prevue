import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';
import request from 'supertest';
import { listAll, readScanDetails } from './list-page.js';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { ScansService } from '../src/scans/scans.service.js';
import { deleteScansForApplications } from './cleanup-scans.js';

type ScanBody = {
  id: string;
  applicationId: string;
  status: string;
  currentStage: string | null;
  progressPercent: number;
  failureReason: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  routes: Array<{ url: string }>;
  elements: Array<{ role: string | null }>;
};

describe('Scans (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let scansService: ScansService;
  let server: Server;
  let origin: string;
  const createdApplicationIds: string[] = [];

  beforeAll(async () => {
    server = createServer(handleFixtureRequest);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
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

    await deleteScansForApplications(prisma, ids);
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

  it('creates, lists, and completes a scan with discovery results', async () => {
    const applicationId = await createApplication(origin);
    const created = await request(app.getHttpServer())
      .post('/scans')
      .send({ applicationId, maxPages: 10, maxDepth: 2 })
      .expect(201);

    const started = created.body as ScanBody;
    expect(['queued', 'running']).toContain(started.status);

    const finished = await waitForScan(started.id, true);
    expect(finished.status).toBe('completed');
    expect(finished.currentStage).toBe('completed');
    expect(finished.progressPercent).toBe(100);
    expect(finished.startedAt).not.toBeNull();
    expect(finished.finishedAt).not.toBeNull();
    expect(finished.routes.map((route) => route.url)).toEqual(
      expect.arrayContaining([origin, `${origin}/about`]),
    );
    expect(finished.elements.length).toBeGreaterThan(0);
    expect(scansService.isBrowserOpen()).toBe(false);

    const listed = await listAll<ScanBody>(app, '/scans', { applicationId });
    expect(listed.some((scan) => scan.id === finished.id)).toBe(true);

    const persisted = await prisma.scan.findUnique({ where: { id: finished.id } });
    expect(persisted?.status).toBe('completed');
    expect(persisted?.progressPercent).toBe(100);
    await expect(prisma.discoveredRoute.count({ where: { scanId: finished.id } })).resolves.toBe(
      finished.routes.length,
    );
  });

  it('records failed scan state and keeps the browser closed', async () => {
    const applicationId = await createApplication('http://127.0.0.1:1');
    const created = await request(app.getHttpServer())
      .post('/scans')
      .send({ applicationId, navigationTimeoutMs: 2000 })
      .expect(201);

    const failed = await waitForScan((created.body as ScanBody).id);
    expect(failed.status).toBe('failed');
    expect(failed.currentStage).toBe('failed');
    expect(failed.failureReason).toBeTruthy();
    expect(failed.finishedAt).not.toBeNull();
    expect(scansService.isBrowserOpen()).toBe(false);

    const persisted = await prisma.scan.findUnique({ where: { id: failed.id } });
    expect(persisted?.status).toBe('failed');
    expect(persisted?.failureReason).toBeTruthy();
  });

  it('rejects a concurrent scan against the same application', async () => {
    const applicationId = await createApplication(`${origin}/slow`);
    const first = await request(app.getHttpServer())
      .post('/scans')
      .send({ applicationId, navigationTimeoutMs: 15000, executionTimeoutMs: 20000 })
      .expect(201);

    await request(app.getHttpServer()).post('/scans').send({ applicationId }).expect(409);

    await request(app.getHttpServer())
      .post(`/scans/${(first.body as ScanBody).id}/cancel`)
      .expect(201);
  });

  it('cancels a running scan, retains collected results, and closes the browser', async () => {
    const applicationId = await createApplication(`${origin}/retain`);
    const created = await request(app.getHttpServer())
      .post('/scans')
      .send({ applicationId, navigationTimeoutMs: 15000, executionTimeoutMs: 20000 })
      .expect(201);

    const scanId = (created.body as ScanBody).id;
    await waitForRoute(scanId, `${origin}/retain`);

    const cancelled = await request(app.getHttpServer())
      .post(`/scans/${scanId}/cancel`)
      .expect(201);
    expect((cancelled.body as ScanBody).status).toBe('cancelled');
    const retained = await readScanDetails<ScanBody>(app, scanId);
    expect(retained.routes.map((route) => route.url)).toContain(`${origin}/retain`);
    expect(scansService.isBrowserOpen()).toBe(false);

    const persistedRoutes = await prisma.discoveredRoute.findMany({ where: { scanId } });
    expect(persistedRoutes.some((route) => route.url === `${origin}/retain`)).toBe(true);

    const repeated = await request(app.getHttpServer()).post(`/scans/${scanId}/cancel`).expect(201);
    expect((repeated.body as ScanBody).status).toBe('cancelled');
  });

  it('pauses at a safe checkpoint, holds progress, resumes, and completes', async () => {
    const applicationId = await createApplication(`${origin}/slow`);
    const created = await request(app.getHttpServer())
      .post('/scans')
      .send({ applicationId, navigationTimeoutMs: 15000, executionTimeoutMs: 60000 })
      .expect(201);
    const scanId = (created.body as ScanBody).id;

    const paused = await request(app.getHttpServer()).post(`/scans/${scanId}/pause`).expect(201);
    expect((paused.body as ScanBody).status).toBe('paused');
    const pausedPercent = (paused.body as ScanBody).progressPercent;
    expect(pausedPercent).toBeLessThan(100);

    const repeatedPause = await request(app.getHttpServer())
      .post(`/scans/${scanId}/pause`)
      .expect(201);
    expect((repeatedPause.body as ScanBody).status).toBe('paused');

    await delay(400);
    const stillPaused = await request(app.getHttpServer()).get(`/scans/${scanId}`).expect(200);
    expect((stillPaused.body as ScanBody).status).toBe('paused');
    expect((stillPaused.body as ScanBody).progressPercent).toBe(pausedPercent);

    const resumed = await request(app.getHttpServer()).post(`/scans/${scanId}/resume`).expect(201);
    expect(['running', 'completed']).toContain((resumed.body as ScanBody).status);

    const repeatedResume = await request(app.getHttpServer())
      .post(`/scans/${scanId}/resume`)
      .expect(201);
    expect(['running', 'completed']).toContain((repeatedResume.body as ScanBody).status);

    const finished = await waitForScan(scanId);
    expect(finished.status).toBe('completed');
    expect(finished.progressPercent).toBe(100);
    expect(scansService.isBrowserOpen()).toBe(false);
  });

  it('cancels a paused scan and rejects invalid transitions', async () => {
    const applicationId = await createApplication(`${origin}/slow`);
    const created = await request(app.getHttpServer())
      .post('/scans')
      .send({ applicationId, navigationTimeoutMs: 15000, executionTimeoutMs: 60000 })
      .expect(201);
    const scanId = (created.body as ScanBody).id;

    await request(app.getHttpServer()).post(`/scans/${scanId}/pause`).expect(201);
    const cancelled = await request(app.getHttpServer())
      .post(`/scans/${scanId}/cancel`)
      .expect(201);
    expect((cancelled.body as ScanBody).status).toBe('cancelled');
    expect((cancelled.body as ScanBody).progressPercent).toBeLessThan(100);
    expect(scansService.isBrowserOpen()).toBe(false);

    await request(app.getHttpServer()).post(`/scans/${scanId}/pause`).expect(409);
    await request(app.getHttpServer()).post(`/scans/${scanId}/resume`).expect(409);
  });

  it('handles overlapping pause and cancel requests without restarting work', async () => {
    const applicationId = await createApplication(`${origin}/slow`);
    const created = await request(app.getHttpServer())
      .post('/scans')
      .send({ applicationId, navigationTimeoutMs: 15000, executionTimeoutMs: 60000 })
      .expect(201);
    const scanId = (created.body as ScanBody).id;

    const [pauseResult, cancelResult] = await Promise.all([
      request(app.getHttpServer()).post(`/scans/${scanId}/pause`),
      request(app.getHttpServer()).post(`/scans/${scanId}/cancel`),
    ]);

    expect([201, 409]).toContain(pauseResult.status);
    expect(cancelResult.status).toBe(201);
    expect((cancelResult.body as ScanBody).status).toBe('cancelled');

    const persisted = await prisma.scan.findUnique({ where: { id: scanId } });
    expect(persisted?.status).toBe('cancelled');
    expect(persisted?.progressPercent).toBeLessThan(100);
    expect(scansService.isBrowserOpen()).toBe(false);
  });

  it('recovers interrupted running scans from persisted state and preserves collected routes', async () => {
    const applicationId = await createApplication(origin);
    const scan = await prisma.scan.create({
      data: {
        targetApplicationId: applicationId,
        status: 'running',
        currentStage: 'browser',
        progressPercent: 50,
        configSnapshot: JSON.stringify({ kind: 'scan' }),
        startedAt: new Date(),
      },
    });
    await prisma.discoveredRoute.create({
      data: {
        scanId: scan.id,
        url: origin,
        discoverySource: 'seed',
      },
    });

    await scansService.startRecovery();

    const recovered = await prisma.scan.findUnique({ where: { id: scan.id } });
    expect(['queued', 'running', 'paused', 'completed']).toContain(recovered?.status);
    await expect(
      prisma.discoveredRoute.count({ where: { scanId: scan.id } }),
    ).resolves.toBeGreaterThanOrEqual(1);
    if (
      recovered &&
      (recovered.status === 'queued' ||
        recovered.status === 'running' ||
        recovered.status === 'paused')
    ) {
      await scansService.cancel(scan.id);
    }
  });

  async function createApplication(baseUrl: string): Promise<string> {
    const created = await request(app.getHttpServer())
      .post('/applications')
      .send({
        name: `Scan ${randomUUID()}`,
        baseUrl,
      })
      .expect(201);
    const id = (created.body as { id: string }).id;
    createdApplicationIds.push(id);
    return id;
  }

  async function waitForScan(id: string, trackProgress = false): Promise<ScanBody> {
    const deadline = Date.now() + 120000;
    let lastProgress = 0;
    while (Date.now() < deadline) {
      const body = await readScanDetails<ScanBody>(app, id);
      if (trackProgress) {
        expect(body.progressPercent).toBeGreaterThanOrEqual(lastProgress);
        if (body.status !== 'completed') {
          expect(body.progressPercent).toBeLessThan(100);
        }
        lastProgress = body.progressPercent;
      }
      if (body.status === 'completed' || body.status === 'failed' || body.status === 'cancelled') {
        return body;
      }
      await delay(150);
    }
    throw new Error(`Scan ${id} did not finish in time.`);
  }

  async function waitForRoute(id: string, url: string): Promise<void> {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const body = await readScanDetails<ScanBody>(app, id);
      if (body.routes.some((route) => route.url === url)) {
        return;
      }
      await delay(50);
    }
    throw new Error(`Scan ${id} did not persist ${url}.`);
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

  if (url.startsWith('/retain')) {
    sendHtml(
      res,
      '<html><head><title>Retain</title></head><body><a href="/slow">Slow</a></body></html>',
    );
    return;
  }

  if (url.startsWith('/about')) {
    sendHtml(
      res,
      '<html><head><title>About</title></head><body><a href="/">Home</a></body></html>',
    );
    return;
  }

  sendHtml(
    res,
    `<html>
      <head><title>Scan Fixture</title></head>
      <body>
        <a href="/about">About</a>
        <button id="save">Save</button>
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
