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

const MODULES = [
  'discovery',
  'browser',
  'api',
  'cross_layer',
  'accessibility',
  'performance',
  'security',
  'regression',
];

type ScanBody = {
  id: string;
  status: string;
  failureReason: string | null;
};

type ReportBody = {
  scanId: string;
  scanStatus: string;
  verdict: string;
  generatedAt: string;
  checks: { total: number; passed: number; failed: number; potential: number; untested: number };
  modules: Array<{ id: string; status: string; checks: { untested: number } }>;
  executiveSummary?: { statement: string; openFindings: number; untestedChecks: number };
  findings: Array<{
    fingerprint: string;
    classification: string;
    expectedBehavior?: string;
    actualBehavior?: string;
    reproductionSteps: string[];
    evidence: Array<{ relativePath: string; fileUrl?: string }>;
  }>;
  findingsBySeverity: Record<string, unknown[]>;
  findingsByClassification: Record<string, unknown[]>;
  coverage: { untestedAreas: string[]; untestedElements: string[]; uncoveredRoutes: string[] };
  regressionCounts: { introduced: number; persistent: number; resolved: number; reopened: number };
  readiness: {
    verdict: string;
    blockers: string[];
    warnings: string[];
    limitations: string[];
    disclaimer: string;
  };
};

describe('Scan reporting (e2e)', () => {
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

  it('builds a consolidated report for a successful scan and exports JSON, HTML and PDF', async () => {
    const scan = await runScan(`${origin}/app`);
    expect(scan.status).toBe('completed');

    const report = (await request(app.getHttpServer()).get(`/scans/${scan.id}/report`).expect(200))
      .body as ReportBody;
    expect(report.scanId).toBe(scan.id);
    expect(report.modules.map((module) => module.id)).toEqual(MODULES);
    expect(report.checks.total).toBe(
      report.checks.passed +
        report.checks.failed +
        report.checks.potential +
        report.checks.untested,
    );
    expect(report.checks.untested).toBeGreaterThan(0);
    expect(report.coverage.untestedAreas.length).toBeGreaterThan(0);
    expect(report.readiness.disclaimer).toContain(
      'does not establish complete application correctness',
    );
    expect(report.readiness.verdict).not.toBe('ready');
    expect(report.executiveSummary?.statement.length).toBeGreaterThan(0);
    expect(Object.keys(report.findingsBySeverity).length + report.findings.length).toBeGreaterThan(
      0,
    );
    if (report.findings.length > 0) {
      expect(report.findings[0]?.reproductionSteps.length).toBeGreaterThan(0);
      expect(report.findings[0]?.expectedBehavior?.length).toBeGreaterThan(0);
      expect(report.findings[0]?.actualBehavior?.length).toBeGreaterThan(0);
      expect(Object.keys(report.findingsByClassification).length).toBeGreaterThan(0);
    }

    const jsonExport = await request(app.getHttpServer())
      .get(`/scans/${scan.id}/report.json`)
      .expect(200);
    expect(jsonExport.headers['content-disposition']).toContain('attachment');
    const exported = JSON.parse(jsonExport.text) as {
      application: { url: string };
      scan: { status: string };
      findings: Array<{
        title: string;
        severity: string;
        reproductionSteps?: string[];
        evidence?: unknown[];
        affectedUrl?: string;
      }>;
    };
    expect(exported.scan.status).toBe('completed');
    expect(exported.application.url.length).toBeGreaterThan(0);
    expect(exported.findings.length).toBeGreaterThan(0);
    expect(exported).not.toHaveProperty('scanId');
    expect(exported).not.toHaveProperty('verdict');
    for (const finding of exported.findings) {
      expect(finding).toMatchObject({
        title: expect.any(String) as string,
        severity: expect.any(String) as string,
      });
    }

    const htmlExport = await request(app.getHttpServer())
      .get(`/scans/${scan.id}/report.html`)
      .expect(200);
    expect(htmlExport.headers['content-disposition']).toContain('attachment');
    expect(htmlExport.text).toContain('Prevue fix report');
    expect(htmlExport.text).toContain('Expected behaviour');
    expect(htmlExport.text).toContain('Problems found');

    const pdfExport = await request(app.getHttpServer())
      .get(`/scans/${scan.id}/report.pdf`)
      .expect(200);
    expect(pdfExport.headers['content-type']).toContain('application/pdf');
    expect(pdfExport.headers['content-disposition']).toContain('attachment');
    expect((pdfExport.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

    const stored = await prisma.report.findUnique({ where: { scanId: scan.id } });
    expect(stored).not.toBeNull();
    const historical = (
      await request(app.getHttpServer()).get(`/scans/${scan.id}/report`).expect(200)
    ).body as ReportBody;
    expect(historical.generatedAt).toBe(report.generatedAt);
  });

  it('keeps a not-ready report for a failed scan', async () => {
    const scan = await runScan('http://127.0.0.1:1', 2000);
    expect(scan.status).toBe('failed');

    const report = (await request(app.getHttpServer()).get(`/scans/${scan.id}/report`).expect(200))
      .body as ReportBody;
    expect(report.scanStatus).toBe('failed');
    expect(report.verdict).toBe('not_ready');
    expect(report.readiness.blockers.length).toBeGreaterThan(0);
    expect(report.modules.map((module) => module.id)).toEqual(MODULES);
    expect(report.modules.some((module) => module.status === 'not_run')).toBe(true);
  });

  it('reports a cancelled scan as partial without treating untested modules as passed', async () => {
    const applicationId = await createApplication(`${origin}/slow`);
    const created = await request(app.getHttpServer())
      .post('/scans')
      .send({ applicationId, navigationTimeoutMs: 15000, executionTimeoutMs: 20000 })
      .expect(201);
    const scanId = (created.body as ScanBody).id;
    await waitForRoute(scanId);

    const cancelled = await request(app.getHttpServer())
      .post(`/scans/${scanId}/cancel`)
      .expect(201);
    expect((cancelled.body as ScanBody).status).toBe('cancelled');

    const report = (await request(app.getHttpServer()).get(`/scans/${scanId}/report`).expect(200))
      .body as ReportBody;
    expect(report.scanStatus).toBe('cancelled');
    expect(report.verdict).toBe('not_ready');
    expect(
      report.modules.some((module) => module.id === 'regression' && module.status === 'not_run'),
    ).toBe(true);
    expect(report.readiness.blockers.some((item) => item.includes('cancelled'))).toBe(true);
    expect(report.coverage.untestedAreas.some((item) => item.includes('did not run'))).toBe(true);
    expect(report.readiness.verdict).toBe('not_ready');
  });

  async function runScan(baseUrl: string, navigationTimeoutMs?: number): Promise<ScanBody> {
    const applicationId = await createApplication(baseUrl);
    const created = await request(app.getHttpServer())
      .post('/scans')
      .send({
        applicationId,
        maxPages: 3,
        maxDepth: 1,
        executionTimeoutMs: 120000,
        ...(navigationTimeoutMs === undefined ? {} : { navigationTimeoutMs }),
      })
      .expect(201);
    return waitForScan((created.body as ScanBody).id);
  }

  async function createApplication(baseUrl: string): Promise<string> {
    const created = await request(app.getHttpServer())
      .post('/applications')
      .send({
        name: `Reports ${randomUUID()}`,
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
      const body = await readScanDetails<ScanBody>(app, id);
      if (body.status === 'completed' || body.status === 'failed' || body.status === 'cancelled') {
        return body;
      }
      await delay(150);
    }
    throw new Error(`Scan ${id} did not finish in time.`);
  }

  async function waitForRoute(scanId: string): Promise<void> {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const routes = await prisma.discoveredRoute.count({ where: { scanId } });
      if (routes > 0) {
        return;
      }
      const scan = await prisma.scan.findUnique({ where: { id: scanId } });
      if (
        scan?.status === 'failed' ||
        scan?.status === 'cancelled' ||
        scan?.status === 'completed'
      ) {
        return;
      }
      await delay(150);
    }
    throw new Error(`Scan ${scanId} did not discover a route in time.`);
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

  sendHtml(
    res,
    `<html>
      <head><title>Reports</title></head>
      <body>
        <button id="go">Go</button>
        <a href="/ok">OK</a>
        <form id="signup">
          <input name="email" required />
          <button type="submit">Join</button>
        </form>
        <script>console.error('report fixture');</script>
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
