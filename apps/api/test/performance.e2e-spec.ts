import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import request from 'supertest';
import { listAll, readScanDetails } from './list-page.js';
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

type FindingBody = {
  fingerprint: string;
  classification: string;
  module: string;
  assumptions: string[];
  evidence: Array<{ type: string; relativePath: string }>;
};

type MetricPayload = {
  measurementType: string;
  disclaimer: string;
  metrics: Array<{ id: string; value: number | null; available: boolean }>;
  thresholds: Array<{ checkId: string; outcome: string }>;
};

describe('Performance testing (e2e)', () => {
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

    const remaining = await prisma.scan.findMany({
      where: { targetApplicationId: { in: ids } },
      orderBy: { createdAt: 'desc' },
    });
    for (const scan of remaining) {
      await prisma.scan.delete({ where: { id: scan.id } });
    }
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

  it('collects laboratory metrics for a fast fixture and records threshold failures for a slow fixture', async () => {
    const fast = await runScan(`${origin}/fast`);
    expect(fast.status).toBe('completed');
    expect(fast.testResults.some((result) => result.checkId === 'perf.audit')).toBe(true);
    expect(
      fast.testResults.some(
        (result) => result.checkId === 'perf.lcp' && result.outcome !== 'error',
      ),
    ).toBe(true);

    const slow = await runScan(`${origin}/slow`);
    expect(slow.status).toBe('completed');
    expect(
      slow.testResults.some(
        (result) =>
          (result.checkId === 'perf.lcp' || result.checkId === 'perf.fcp') &&
          result.outcome === 'fail',
      ),
    ).toBe(true);

    const evidence = await prisma.evidence.findMany({
      where: { scanId: slow.id, type: 'snapshot' },
    });
    const perfEvidence = evidence.find((item) => item.relativePath.includes('perf-'));
    expect(perfEvidence).toBeDefined();
    expect(existsSync(resolve(getEvidenceDir(), perfEvidence!.relativePath))).toBe(true);
    const payload = JSON.parse(
      readFileSync(resolve(getEvidenceDir(), perfEvidence!.relativePath), 'utf8'),
    ) as MetricPayload;
    expect(payload.measurementType).toBe('laboratory');
    expect(payload.disclaimer.toLowerCase()).toContain('not real-user');
    expect(
      payload.metrics.some((item) => item.id === 'largest-contentful-paint' && item.available),
    ).toBe(true);
    expect(
      payload.metrics.some(
        (item) => item.id === 'interaction-to-next-paint' && item.available === false,
      ),
    ).toBe(true);

    const findings = await listAll<FindingBody>(app, '/findings', {
      scanId: slow.id,
      module: 'performance',
    });
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((finding) => finding.classification === 'confirmed_defect')).toBe(true);
    expect(
      findings.every((finding) => finding.assumptions.some((item) => item.includes('laboratory'))),
    ).toBe(true);
    const fingerprints = findings.map((finding) => finding.fingerprint);
    expect(new Set(fingerprints).size).toBe(fingerprints.length);
    expect(findings.some((finding) => finding.evidence.length > 0)).toBe(true);
  });

  it('fails the scan on navigation timeout and closes the browser', async () => {
    const applicationId = await createApplication(`${origin}/hang`);
    const created = await request(app.getHttpServer())
      .post('/scans')
      .send({ applicationId, navigationTimeoutMs: 1500, executionTimeoutMs: 20000 })
      .expect(201);

    const finished = await waitForScan((created.body as ScanBody).id);
    expect(finished.status).toBe('failed');
    expect(finished.failureReason?.toLowerCase()).toContain('timeout');
    expect(scansService.isBrowserOpen()).toBe(false);
  });

  it('cancels performance testing and closes the browser', async () => {
    const applicationId = await createApplication(`${origin}/cancel`);
    const created = await request(app.getHttpServer())
      .post('/scans')
      .send({
        applicationId,
        navigationTimeoutMs: 15000,
        executionTimeoutMs: 60000,
        maxPages: 5,
        maxDepth: 2,
      })
      .expect(201);

    const scanId = (created.body as ScanBody).id;
    await waitForStage(scanId, 'performance');

    const cancelled = await request(app.getHttpServer())
      .post(`/scans/${scanId}/cancel`)
      .expect(201);
    expect((cancelled.body as ScanBody).status).toBe('cancelled');
    expect(scansService.isBrowserOpen()).toBe(false);
  });

  async function runScan(baseUrl: string): Promise<ScanBody> {
    const applicationId = await createApplication(baseUrl);
    const created = await request(app.getHttpServer())
      .post('/scans')
      .send({ applicationId, maxPages: 2, maxDepth: 1 })
      .expect(201);
    return waitForScan((created.body as ScanBody).id);
  }

  async function createApplication(baseUrl: string): Promise<string> {
    const created = await request(app.getHttpServer())
      .post('/applications')
      .send({
        name: `Perf ${randomUUID()}`,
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
      await delay(200);
    }
    throw new Error(`Scan ${id} did not finish in time.`);
  }

  async function waitForStage(id: string, stage: string): Promise<void> {
    const deadline = Date.now() + 40000;
    while (Date.now() < deadline) {
      const body = await readScanDetails<ScanBody>(app, id);
      if (
        body.currentStage === stage ||
        body.status === 'cancelled' ||
        body.status === 'completed'
      ) {
        return;
      }
      await delay(50);
    }
    throw new Error(`Scan ${id} did not reach the ${stage} stage.`);
  }
});

function handleFixtureRequest(req: IncomingMessage, res: ServerResponse): void {
  const url = req.url ?? '/';

  if (url.startsWith('/hang')) {
    return;
  }

  if (url.startsWith('/slow')) {
    setTimeout(() => {
      sendHtml(
        res,
        '<html lang="en"><head><title>Slow</title></head><body><h1>Slow</h1></body></html>',
      );
    }, 3500);
    return;
  }

  if (url.startsWith('/cancel')) {
    sendHtml(
      res,
      '<html lang="en"><head><title>Cancel</title></head><body><h1>Cancel</h1><a href="/slow">Slow</a></body></html>',
    );
    return;
  }

  sendHtml(
    res,
    '<html lang="en"><head><title>Fast</title></head><body><h1>Fast</h1></body></html>',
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
