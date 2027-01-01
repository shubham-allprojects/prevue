import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';
import request from 'supertest';
import { readScanDetails } from './list-page.js';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { ScansService } from '../src/scans/scans.service.js';
import { deleteScansForApplications } from './cleanup-scans.js';

type ScanBody = {
  id: string;
  status: string;
  currentStage: string | null;
  testResults: Array<{ checkId: string; target: string; outcome: string }>;
};

describe('API testing (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let scansService: ScansService;
  let server: Server;
  let origin: string;
  const createdApplicationIds: string[] = [];
  const previousTimeout = process.env.API_REQUEST_TIMEOUT_MS;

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
    process.env.API_REQUEST_TIMEOUT_MS = previousTimeout;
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
    await new Promise<void>((resolveClose, reject) => {
      server.close((error) => (error ? reject(error) : resolveClose()));
    });
  });

  it('records passing API checks and OpenAPI contract validation', async () => {
    const scan = await runScan(`${origin}/ok`, `${origin}/openapi.json`);
    expect(scan.status).toBe('completed');
    expect(
      scan.testResults.some(
        (result) =>
          result.checkId === 'api.unexpected_status' &&
          result.outcome === 'pass' &&
          result.target.includes('/api/ok'),
      ),
    ).toBe(true);

    const network = await prisma.evidence.findMany({
      where: { scanId: scan.id, type: 'network' },
    });
    expect(network.length).toBeGreaterThan(0);
  });

  it('records failed, malformed, timed out, blocked and contract failures', async () => {
    process.env.API_REQUEST_TIMEOUT_MS = '1000';
    const scan = await runScan(`${origin}/fail`, `${origin}/openapi.json`);
    expect(scan.status).toBe('completed');
    expect(
      scan.testResults.some(
        (result) => result.checkId === 'api.unexpected_status' && result.outcome === 'fail',
      ),
    ).toBe(true);
    expect(
      scan.testResults.some(
        (result) => result.checkId === 'api.invalid_json' && result.outcome === 'fail',
      ),
    ).toBe(true);
    expect(
      scan.testResults.some(
        (result) => result.checkId === 'api.timeout' && result.outcome === 'fail',
      ),
    ).toBe(true);
    expect(
      scan.testResults.some(
        (result) => result.checkId === 'api.missing_required_field' && result.outcome === 'fail',
      ),
    ).toBe(true);
    expect(
      scan.testResults.some(
        (result) => result.checkId === 'api.blocked_destination' && result.outcome === 'fail',
      ),
    ).toBe(true);

    const findings = await prisma.finding.findMany({
      where: { scanId: scan.id, module: 'api' },
    });
    const fingerprints = findings.map((finding) => finding.fingerprint);
    expect(findings.length).toBeGreaterThan(0);
    expect(new Set(fingerprints).size).toBe(fingerprints.length);

    const exchanges = await prisma.evidence.findMany({
      where: { scanId: scan.id, type: 'api_exchange' },
    });
    expect(exchanges.length).toBeGreaterThan(0);
    expect(exchanges.some((item) => item.findingId !== null)).toBe(true);
  });

  async function runScan(baseUrl: string, openApiUrl: string): Promise<ScanBody> {
    const createdApp = await request(app.getHttpServer())
      .post('/applications')
      .send({
        name: `API ${randomUUID()}`,
        baseUrl,
        apiBaseUrl: origin,
      })
      .expect(201);
    const applicationId = (createdApp.body as { id: string }).id;
    createdApplicationIds.push(applicationId);

    const created = await request(app.getHttpServer())
      .post('/scans')
      .send({ applicationId, maxPages: 5, maxDepth: 1, openApiUrl })
      .expect(201);
    return waitForScan((created.body as ScanBody).id);
  }

  async function waitForScan(id: string): Promise<ScanBody> {
    const deadline = Date.now() + 120000;
    while (Date.now() < deadline) {
      const body = await readScanDetails<ScanBody>(app, id);
      if (body.status === 'completed' || body.status === 'failed' || body.status === 'cancelled') {
        return body;
      }
      await delay(150);
    }
    throw new Error(`Scan ${id} did not finish in time.`);
  }
});

function handleFixtureRequest(req: IncomingMessage, res: ServerResponse): void {
  const url = req.url ?? '/';

  if (url.startsWith('/openapi.json')) {
    sendJson(res, 200, {
      openapi: '3.0.0',
      paths: {
        '/api/ok': {
          get: {
            responses: {
              '200': {
                content: {
                  'application/json': {
                    schema: { required: ['id', 'name'] },
                  },
                },
              },
            },
          },
        },
        '/api/incomplete': {
          get: {
            responses: {
              '200': {
                content: {
                  'application/json': {
                    schema: { required: ['id', 'name'] },
                  },
                },
              },
            },
          },
        },
        '/api/fail': { get: { responses: { '200': { description: 'unused' } } } },
        '/api/bad': { get: { responses: { '200': { description: 'unused' } } } },
        '/api/slow': { get: { responses: { '200': { description: 'unused' } } } },
      },
    });
    return;
  }

  if (url.startsWith('/api/ok')) {
    sendJson(res, 200, { id: 1, name: 'ok' });
    return;
  }
  if (url.startsWith('/api/incomplete')) {
    sendJson(res, 200, { id: 1 });
    return;
  }
  if (url.startsWith('/api/fail')) {
    sendJson(res, 500, { error: true });
    return;
  }
  if (url.startsWith('/api/bad')) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{');
    return;
  }
  if (url.startsWith('/api/slow')) {
    setTimeout(() => sendJson(res, 200, { id: 2, name: 'slow' }), 2500);
    return;
  }

  if (url.startsWith('/fail')) {
    sendHtml(
      res,
      `<html><head><title>Fail</title></head><body>
        <script>
          fetch('/api/fail');
          fetch('/api/bad');
          fetch('/api/incomplete');
          fetch('http://169.254.169.254/latest');
        </script>
      </body></html>`,
    );
    return;
  }

  sendHtml(
    res,
    `<html><head><title>OK</title></head><body>
      <script>fetch('/api/ok');</script>
    </body></html>`,
  );
}

function sendHtml(res: ServerResponse, html: string): void {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(html);
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function delay(ms: number): Promise<void> {
  return new Promise((resolveDelay) => {
    setTimeout(resolveDelay, ms);
  });
}
