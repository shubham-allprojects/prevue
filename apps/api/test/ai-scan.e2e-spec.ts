import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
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
  status: string;
  mode?: string;
  standardScanId?: string | null;
  reusedStandardScan?: boolean;
  currentStage: string | null;
  progressPercent: number;
  failureReason: string | null;
  aiUsage?: {
    testsExecuted: number;
    findingsDiscovered: number;
    currentActivity: string | null;
    stoppedReason: string | null;
    estimatedCostUsd: number;
  } | null;
};

describe('AI Advanced Scan (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let scansService: ScansService;
  let server: Server;
  let origin: string;
  const createdApplicationIds: string[] = [];
  const originalScripted = process.env.AI_SCAN_SCRIPTED;
  const originalKey = process.env.OPENAI_API_KEY;

  beforeAll(async () => {
    process.env.AI_SCAN_SCRIPTED = '1';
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
    const scans = await prisma.scan.findMany({ where: { targetApplicationId: { in: ids } } });
    for (const scan of scans) {
      if (scan.status === 'queued' || scan.status === 'running' || scan.status === 'paused') {
        await scansService.cancel(scan.id).catch(() => undefined);
      }
    }
    await deleteScansForApplications(prisma, ids);
    await prisma.targetApplication.deleteMany({ where: { id: { in: ids } } });
  });

  afterAll(async () => {
    await app.close();
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    if (originalScripted === undefined) {
      delete process.env.AI_SCAN_SCRIPTED;
    } else {
      process.env.AI_SCAN_SCRIPTED = originalScripted;
    }
    if (originalKey === undefined) {
      delete process.env.OPENAI_API_KEY;
    } else {
      process.env.OPENAI_API_KEY = originalKey;
    }
  });

  it('rejects AI Advanced Scan when OpenAI is not configured and scripted mode is off', async () => {
    const previousScripted = process.env.AI_SCAN_SCRIPTED;
    const previousKey = process.env.OPENAI_API_KEY;
    delete process.env.AI_SCAN_SCRIPTED;
    delete process.env.OPENAI_API_KEY;
    try {
      const applicationId = await createApplication(origin);
      const response = await request(app.getHttpServer())
        .post('/scans')
        .send({ applicationId, mode: 'ai_advanced' })
        .expect(503);
      expect(JSON.stringify(response.body)).toContain('OpenAI is not configured');
      expect(JSON.stringify(response.body)).not.toContain('sk-');
    } finally {
      if (previousScripted === undefined) {
        delete process.env.AI_SCAN_SCRIPTED;
      } else {
        process.env.AI_SCAN_SCRIPTED = previousScripted;
      }
      if (previousKey === undefined) {
        delete process.env.OPENAI_API_KEY;
      } else {
        process.env.OPENAI_API_KEY = previousKey;
      }
    }
  });

  it('keeps Standard Scan independent of AI usage records', async () => {
    const applicationId = await createApplication(origin);
    const created = await request(app.getHttpServer())
      .post('/scans')
      .send({ applicationId, mode: 'standard', maxPages: 3, executionTimeoutMs: 120000 })
      .expect(201);
    const finished = await waitForScan((created.body as ScanBody).id);
    expect(finished.status).toBe('completed');
    expect(finished.mode).toBe('standard');
    await expect(
      prisma.aiScanUsage.findUnique({ where: { scanId: finished.id } }),
    ).resolves.toBeNull();
  });

  it('explores the fixture, records an AI finding, and stores usage', async () => {
    const applicationId = await createApplication(origin);
    const created = await request(app.getHttpServer())
      .post('/scans')
      .send({ applicationId, mode: 'ai_advanced', maxPages: 3, executionTimeoutMs: 300000 })
      .expect(201);
    const started = created.body as ScanBody;
    expect(started.mode).toBe('ai_advanced');

    const finished = await waitForScan(started.id);
    expect(finished.status).toBe('completed');
    expect(finished.standardScanId).toBeTruthy();
    expect(finished.aiUsage?.testsExecuted ?? 0).toBeGreaterThan(0);

    const findings = await listAll<{
      module: string;
      source?: string;
      title: string;
      scanId: string;
      classification: string;
      severity: string;
      reproductionSteps: string[];
      evidence: Array<{ type: string }>;
    }>(app, '/findings', { scanId: finished.id });
    expect(
      findings.some((finding) => finding.source === 'standard' || finding.module !== 'ai'),
    ).toBe(true);
    const scenarios = findings.filter((finding) => finding.title.startsWith('Suggested scenario:'));
    expect(scenarios.length).toBeGreaterThan(0);
    expect(scenarios.every((finding) => finding.classification === 'untested_area')).toBe(true);
    expect(scenarios.every((finding) => finding.severity === 'informational')).toBe(true);
    const aiFinding = findings.find(
      (finding) =>
        (finding.module === 'ai' || finding.source === 'ai') &&
        !finding.title.startsWith('Suggested scenario:'),
    );
    if (aiFinding) {
      expect(aiFinding.title).toMatch(/invalid/i);
      expect(aiFinding.reproductionSteps.length).toBeGreaterThan(0);
      expect(aiFinding.evidence.some((item) => item.type === 'screenshot')).toBe(true);
      expect(findings.filter((finding) => finding.title === aiFinding.title)).toHaveLength(1);
    }

    const report = (
      await request(app.getHttpServer()).get(`/scans/${finished.id}/report`).expect(200)
    ).body as { findings: Array<{ source?: string; title: string }> };
    expect(report.findings.length).toBe(findings.length);
    expect(
      report.findings.some(
        (finding) => finding.source === 'Standard Detection' || finding.source === 'AI Discovered',
      ),
    ).toBe(true);
  });

  it('reuses a recent completed Standard Scan and does not reuse failed or stale scans', async () => {
    const applicationId = await createApplication(origin);
    const standard = await request(app.getHttpServer())
      .post('/scans')
      .send({ applicationId, mode: 'standard', maxPages: 3, executionTimeoutMs: 120000 })
      .expect(201);
    const standardFinished = await waitForScan((standard.body as ScanBody).id);
    expect(standardFinished.status).toBe('completed');

    const reused = await request(app.getHttpServer())
      .post('/scans')
      .send({ applicationId, mode: 'ai_advanced', maxPages: 3, executionTimeoutMs: 300000 })
      .expect(201);
    const reusedStarted = reused.body as ScanBody;
    expect(reusedStarted.standardScanId).toBe(standardFinished.id);
    expect(reusedStarted.reusedStandardScan).toBe(true);
    const reusedFinished = await waitForScan(reusedStarted.id);
    expect(reusedFinished.status).toBe('completed');
    expect(reusedFinished.standardScanId).toBe(standardFinished.id);

    await prisma.scan.update({
      where: { id: standardFinished.id },
      data: { status: 'failed', failureReason: 'forced failure', finishedAt: new Date() },
    });
    const afterFailed = await request(app.getHttpServer())
      .post('/scans')
      .send({ applicationId, mode: 'ai_advanced', maxPages: 3, executionTimeoutMs: 300000 })
      .expect(201);
    expect((afterFailed.body as ScanBody).standardScanId).not.toBe(standardFinished.id);
    await waitForScan((afterFailed.body as ScanBody).id);

    await prisma.scan.update({
      where: { id: standardFinished.id },
      data: { status: 'cancelled', failureReason: 'forced cancel', finishedAt: new Date() },
    });
    const afterCancelled = await request(app.getHttpServer())
      .post('/scans')
      .send({ applicationId, mode: 'ai_advanced', maxPages: 3, executionTimeoutMs: 300000 })
      .expect(201);
    expect((afterCancelled.body as ScanBody).standardScanId).not.toBe(standardFinished.id);
    await waitForScan((afterCancelled.body as ScanBody).id);

    await prisma.scan.updateMany({
      where: { targetApplicationId: applicationId, status: 'completed' },
      data: { finishedAt: new Date(Date.now() - 25 * 60 * 60 * 1000) },
    });
    const afterStale = await request(app.getHttpServer())
      .post('/scans')
      .send({ applicationId, mode: 'ai_advanced', maxPages: 3, executionTimeoutMs: 300000 })
      .expect(201);
    expect((afterStale.body as ScanBody).reusedStandardScan).not.toBe(true);
    await waitForScan((afterStale.body as ScanBody).id);
  });

  it('retries a failed scan from persisted checkpoints', async () => {
    const applicationId = await createApplication(origin);
    const created = await request(app.getHttpServer())
      .post('/scans')
      .send({ applicationId, mode: 'standard', maxPages: 3, executionTimeoutMs: 120000 })
      .expect(201);
    const finished = await waitForScan((created.body as ScanBody).id);
    await prisma.scan.update({
      where: { id: finished.id },
      data: {
        status: 'failed',
        currentStage: 'failed',
        failureReason: 'network timeout',
        finishedAt: new Date(),
        configSnapshot: JSON.stringify({
          ...JSON.parse(
            (await prisma.scan.findUniqueOrThrow({ where: { id: finished.id } })).configSnapshot,
          ),
          completedStages: [
            'discovery',
            'browser',
            'accessibility',
            'performance',
            'api',
            'cross_layer',
            'security',
            'intelligence',
            'regression',
          ],
          lastCheckpoint: 'regression',
          retryCount: 3,
        }),
      },
    });
    const retried = await request(app.getHttpServer())
      .post(`/scans/${finished.id}/retry`)
      .expect(201);
    expect(['queued', 'running', 'completed']).toContain((retried.body as ScanBody).status);
    const afterRetry = await waitForScan(finished.id);
    expect(afterRetry.status).toBe('completed');
  });

  it('pauses, resumes, and cancels an AI Advanced Scan', async () => {
    const applicationId = await createApplication(origin);
    const created = await request(app.getHttpServer())
      .post('/scans')
      .send({ applicationId, mode: 'ai_advanced', maxPages: 3, executionTimeoutMs: 300000 })
      .expect(201);
    const scanId = (created.body as ScanBody).id;
    await waitForStatus(scanId, ['running', 'paused']);

    const paused = await request(app.getHttpServer()).post(`/scans/${scanId}/pause`).expect(201);
    expect((paused.body as ScanBody).status).toBe('paused');

    const resumed = await request(app.getHttpServer()).post(`/scans/${scanId}/resume`).expect(201);
    expect(['running', 'completed']).toContain((resumed.body as ScanBody).status);

    const cancelled = await request(app.getHttpServer())
      .post(`/scans/${scanId}/cancel`)
      .expect(201);
    expect(['cancelled', 'completed']).toContain((cancelled.body as ScanBody).status);
  });

  async function createApplication(baseUrl: string): Promise<string> {
    const created = await request(app.getHttpServer())
      .post('/applications')
      .send({ name: `ai-fixture-${Date.now()}`, baseUrl })
      .expect(201);
    const id = (created.body as { id: string }).id;
    createdApplicationIds.push(id);
    return id;
  }

  async function waitForScan(id: string): Promise<ScanBody> {
    const deadline = Date.now() + 280000;
    while (Date.now() < deadline) {
      const scan = await readScanDetails<ScanBody>(app, id);
      if (scan.status === 'completed' || scan.status === 'failed' || scan.status === 'cancelled') {
        return scan;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error(`Scan ${id} did not finish.`);
  }

  async function waitForStatus(id: string, statuses: string[]): Promise<void> {
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      const response = await request(app.getHttpServer())
        .get(`/scans/${id}?view=status`)
        .expect(200);
      if (statuses.includes((response.body as ScanBody).status)) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Scan ${id} did not reach ${statuses.join(', ')}.`);
  }
});

function handleFixtureRequest(request: IncomingMessage, response: ServerResponse): void {
  const url = request.url ?? '/';
  if (url.startsWith('/submit')) {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ ok: true }));
    return;
  }
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  response.end(`<!doctype html>
<html>
  <head><title>Contact</title></head>
  <body>
    <h1>Contact us</h1>
    <form id="contact">
      <label>Email <input name="email" type="text" /></label>
      <button type="submit">Send message</button>
    </form>
    <button type="button">Delete account</button>
    <p id="result"></p>
    <script>
      document.getElementById('contact').addEventListener('submit', async (event) => {
        event.preventDefault();
        await fetch('/submit', { method: 'POST' });
        document.getElementById('result').textContent = 'Thanks, we received your message';
      });
    </script>
  </body>
</html>`);
}
