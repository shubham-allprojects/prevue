import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { getEvidenceDir } from '../src/database/storage-paths.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { ScansService } from '../src/scans/scans.service.js';

type ScanBody = {
  id: string;
  status: string;
  currentStage: string | null;
  failureReason: string | null;
  testResults: Array<{ checkId: string; target: string; outcome: string }>;
};

describe('Browser testing (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let scansService: ScansService;
  let server: Server;
  let origin: string;
  const createdApplicationIds: string[] = [];

  beforeAll(async () => {
    server = createServer(handleFixtureRequest);
    await new Promise<void>((resolveListen) => {
      server.listen(0, '127.0.0.1', () => resolveListen());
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

    await prisma.scan.deleteMany({
      where: { targetApplicationId: { in: ids } },
    });
    await prisma.targetApplication.deleteMany({
      where: { id: { in: ids } },
    });
  });

  afterAll(async () => {
    await app.close();
    await new Promise<void>((resolveClose, reject) => {
      server.close((error) => (error ? reject(error) : resolveClose()));
    });
  });

  it('records passing checks for a working UI fixture', async () => {
    const scan = await runScan(`${origin}/working`);
    expect(scan.status).toBe('completed');
    expect(scan.testResults.some((result) => result.checkId === 'button.interaction' && result.outcome === 'pass')).toBe(
      true,
    );
    expect(
      scan.testResults.some(
        (result) => result.checkId === 'link.visible_navigation' && result.outcome === 'pass',
      ),
    ).toBe(true);
    expect(
      scan.testResults.some(
        (result) => result.checkId === 'input.interaction' && result.outcome === 'pass',
      ),
    ).toBe(true);
    expect(
      scan.testResults.some(
        (result) => result.checkId === 'form.required_validation' && result.outcome === 'pass',
      ),
    ).toBe(true);
    expect(scansService.isBrowserOpen()).toBe(false);
  });

  it('records failures and screenshots for a broken UI fixture', async () => {
    const scan = await runScan(`${origin}/broken`);
    expect(scan.status).toBe('completed');
    expect(scan.testResults.some((result) => result.outcome === 'fail')).toBe(true);
    expect(scan.testResults.some((result) => result.checkId === 'console.error' && result.outcome === 'fail')).toBe(
      true,
    );
    expect(
      scan.testResults.some(
        (result) => result.checkId === 'network.request_failed' && result.outcome === 'fail',
      ),
    ).toBe(true);

    const evidence = await prisma.evidence.findMany({
      where: { scanId: scan.id, type: 'screenshot' },
    });
    expect(evidence.length).toBeGreaterThan(0);
    expect(existsSync(resolve(getEvidenceDir(), evidence[0].relativePath))).toBe(true);

    const persisted = await prisma.testResult.findMany({ where: { scanId: scan.id } });
    expect(persisted.length).toBe(scan.testResults.length);
  });

  it('fails the scan on browser navigation timeout and closes the browser', async () => {
    const applicationId = await createApplication(`${origin}/hang`);
    const created = await request(app.getHttpServer())
      .post('/scans')
      .send({ applicationId, navigationTimeoutMs: 1000, executionTimeoutMs: 15000 })
      .expect(201);

    const finished = await waitForScan((created.body as ScanBody).id);
    expect(finished.status).toBe('failed');
    expect(finished.failureReason?.toLowerCase()).toContain('timeout');
    expect(scansService.isBrowserOpen()).toBe(false);
  });

  it('cancels browser testing, retains results, and closes the browser', async () => {
    const applicationId = await createApplication(`${origin}/cancel`);
    const created = await request(app.getHttpServer())
      .post('/scans')
      .send({ applicationId, navigationTimeoutMs: 15000, executionTimeoutMs: 30000 })
      .expect(201);

    const scanId = (created.body as ScanBody).id;
    await waitForBrowserStage(scanId);

    const cancelled = await request(app.getHttpServer()).post(`/scans/${scanId}/cancel`).expect(201);
    expect((cancelled.body as ScanBody).status).toBe('cancelled');
    expect(scansService.isBrowserOpen()).toBe(false);

    const routes = await prisma.discoveredRoute.findMany({ where: { scanId } });
    expect(routes.length).toBeGreaterThan(0);
  });

  async function runScan(baseUrl: string): Promise<ScanBody> {
    const applicationId = await createApplication(baseUrl);
    const created = await request(app.getHttpServer())
      .post('/scans')
      .send({ applicationId, maxPages: 5, maxDepth: 2 })
      .expect(201);
    return waitForScan((created.body as ScanBody).id);
  }

  async function createApplication(baseUrl: string): Promise<string> {
    const created = await request(app.getHttpServer())
      .post('/applications')
      .send({
        name: `Browser ${randomUUID()}`,
        baseUrl,
      })
      .expect(201);
    const id = (created.body as { id: string }).id;
    createdApplicationIds.push(id);
    return id;
  }

  async function waitForScan(id: string): Promise<ScanBody> {
    const deadline = Date.now() + 120000;
    while (Date.now() < deadline) {
      const response = await request(app.getHttpServer()).get(`/scans/${id}`).expect(200);
      const body = response.body as ScanBody;
      if (body.status === 'completed' || body.status === 'failed' || body.status === 'cancelled') {
        return body;
      }
      await delay(150);
    }
    throw new Error(`Scan ${id} did not finish in time.`);
  }

  async function waitForBrowserStage(id: string): Promise<void> {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const response = await request(app.getHttpServer()).get(`/scans/${id}`).expect(200);
      const body = response.body as ScanBody;
      if (body.currentStage === 'browser' || body.status === 'completed') {
        return;
      }
      await delay(50);
    }
    throw new Error(`Scan ${id} did not reach the browser stage.`);
  }
});

function handleFixtureRequest(req: IncomingMessage, res: ServerResponse): void {
  const url = req.url ?? '/';

  if (url.startsWith('/ok')) {
    sendHtml(res, '<html><head><title>OK</title></head><body>ok</body></html>');
    return;
  }

  if (url.startsWith('/missing')) {
    res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<html><head><title>Missing</title></head><body>missing</body></html>');
    return;
  }

  if (url.startsWith('/api-fail')) {
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end('{"error":true}');
    return;
  }

  if (url.startsWith('/hang')) {
    return;
  }

  if (url.startsWith('/slow')) {
    setTimeout(() => {
      sendHtml(res, '<html><head><title>Slow</title></head><body>slow</body></html>');
    }, 4000);
    return;
  }

  if (url.startsWith('/cancel')) {
    sendHtml(
      res,
      '<html><head><title>Cancel</title></head><body><a href="/slow">Slow</a><button id="go">Go</button></body></html>',
    );
    return;
  }

  if (url.startsWith('/broken')) {
    sendHtml(
      res,
      `<html>
        <head><title>Broken</title></head>
        <body>
          <button id="hidden" style="display:none">Hidden</button>
          <button id="disabled" disabled>Disabled</button>
          <a href="/missing">Broken link</a>
          <form id="broken-form" novalidate action="/ok">
            <input name="email" required />
            <button type="submit">Send</button>
          </form>
          <script>
            console.error('fixture console error');
            fetch('/api-fail');
          </script>
        </body>
      </html>`,
    );
    return;
  }

  sendHtml(
    res,
    `<html>
      <head><title>Working</title></head>
      <body>
        <button id="go" onclick="document.getElementById('status').textContent='done'">Go</button>
        <div id="status">idle</div>
        <a href="/ok">OK</a>
        <input id="name" name="name" />
        <form id="signup">
          <input name="email" required />
          <button type="submit">Join</button>
        </form>
      </body>
    </html>`,
  );
}

function sendHtml(res: ServerResponse, html: string): void {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(html);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolveDelay) => {
    setTimeout(resolveDelay, ms);
  });
}
