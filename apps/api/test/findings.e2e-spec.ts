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
  progressPercent: number;
};

type FindingBody = {
  id: string;
  scanId: string;
  fingerprint: string;
  classification: string;
  module: string;
  severity: string;
  title: string;
  status: string;
  comparison: string | null;
  description: string;
  expectedBehavior: string;
  actualBehavior: string;
  probableRootCause: string;
  suggestedFix: string | null;
  rootCause: string | null;
  evidenceNotes: string[];
  assumptions: string[];
  reproductionSteps: string[];
  evidence: Array<{
    id: string;
    type: string;
    relativePath: string;
    available: boolean;
    contentType: string;
    fileUrl: string;
  }>;
};

describe('Bug intelligence (e2e)', () => {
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

  it('classifies findings, preserves evidence and groups duplicate fingerprints', async () => {
    const scan = await runScan(`${origin}/broken`);
    expect(scan.status).toBe('completed');
    expect(scan.progressPercent).toBe(100);

    const listed = await request(app.getHttpServer())
      .get('/findings')
      .query({ scanId: scan.id, sortBy: 'severity', sortOrder: 'asc' })
      .expect(200);
    const findings = listed.body as FindingBody[];
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.some((finding) => finding.classification === 'confirmed_defect')).toBe(true);
    expect(findings.some((finding) => finding.module === 'browser')).toBe(true);
    expect(findings.some((finding) => finding.severity === 'medium' || finding.severity === 'high')).toBe(true);
    expect(findings.every((finding) => finding.rootCause !== null && finding.rootCause.length > 0)).toBe(true);
    expect(findings.every((finding) => finding.assumptions.length > 0)).toBe(true);
    expect(findings.every((finding) => finding.reproductionSteps.length > 0)).toBe(true);
    expect(findings.every((finding) => finding.description.length > 0)).toBe(true);
    expect(findings.every((finding) => finding.expectedBehavior.length > 0)).toBe(true);
    expect(findings.every((finding) => finding.actualBehavior.length > 0)).toBe(true);
    expect(findings.every((finding) => finding.probableRootCause.length > 0)).toBe(true);

    const fingerprints = findings.map((finding) => finding.fingerprint);
    expect(new Set(fingerprints).size).toBe(fingerprints.length);

    const withEvidence = findings.find((finding) => finding.evidence.length > 0);
    expect(withEvidence).toBeDefined();
    expect(existsSync(resolve(getEvidenceDir(), withEvidence!.evidence[0].relativePath))).toBe(true);
    expect(withEvidence!.evidence[0].available).toBe(true);

    const fileResponse = await request(app.getHttpServer())
      .get(withEvidence!.evidence[0].fileUrl)
      .expect(200);
    expect(fileResponse.headers['content-type']).toContain(withEvidence!.evidence[0].contentType);
    expect(Number(fileResponse.headers['content-length'] ?? 0)).toBeGreaterThan(0);

    const downloadResponse = await request(app.getHttpServer())
      .get(`${withEvidence!.evidence[0].fileUrl}?download=1`)
      .expect(200);
    expect(downloadResponse.headers['content-disposition']).toContain('attachment');

    await request(app.getHttpServer())
      .get(`/findings/${withEvidence!.id}/evidence/missing-evidence/file`)
      .expect(404);

    const filtered = await request(app.getHttpServer())
      .get('/findings')
      .query({ scanId: scan.id, classification: 'confirmed_defect', module: 'browser' })
      .expect(200);
    expect((filtered.body as FindingBody[]).every((finding) => finding.module === 'browser')).toBe(true);

    const detail = await request(app.getHttpServer()).get(`/findings/${findings[0].id}`).expect(200);
    expect((detail.body as FindingBody).id).toBe(findings[0].id);
  });

  it('tracks lifecycle status and compares repeated scans', async () => {
    const applicationId = await createApplication(`${origin}/broken`);
    const first = await startScan(applicationId);
    expect(first.status).toBe('completed');

    const firstFindings = (
      await request(app.getHttpServer()).get('/findings').query({ scanId: first.id }).expect(200)
    ).body as FindingBody[];
    expect(firstFindings.length).toBeGreaterThan(0);
    expect(firstFindings.every((finding) => finding.comparison === 'introduced')).toBe(true);

    const resolved = await request(app.getHttpServer())
      .patch(`/findings/${firstFindings[0].id}`)
      .send({ status: 'resolved' })
      .expect(200);
    expect((resolved.body as FindingBody).status).toBe('resolved');

    const reopened = await request(app.getHttpServer())
      .patch(`/findings/${firstFindings[0].id}`)
      .send({ status: 'reopened' })
      .expect(200);
    expect((reopened.body as FindingBody).status).toBe('reopened');

    await request(app.getHttpServer())
      .patch(`/applications/${applicationId}`)
      .send({ baseUrl: `${origin}/working` })
      .expect(200);

    const second = await startScan(applicationId, first.id);
    expect(second.status).toBe('completed');

    const comparison = await request(app.getHttpServer())
      .get('/findings/compare')
      .query({ scanId: second.id, baselineScanId: first.id })
      .expect(200);
    const body = comparison.body as {
      persistent: FindingBody[];
      resolved: FindingBody[];
      introduced: FindingBody[];
      reopened: FindingBody[];
    };
    expect(body.resolved.length).toBeGreaterThan(0);

    await request(app.getHttpServer())
      .patch(`/applications/${applicationId}`)
      .send({ baseUrl: `${origin}/broken` })
      .expect(200);
    const third = await startScan(applicationId, second.id);
    const reopenedComparison = await request(app.getHttpServer())
      .get('/findings/compare')
      .query({ scanId: third.id, baselineScanId: first.id })
      .expect(200);
    const reopenedBody = reopenedComparison.body as { persistent: FindingBody[]; reopened: FindingBody[] };
    expect(reopenedBody.persistent.length + reopenedBody.reopened.length).toBeGreaterThan(0);
  });

  async function runScan(baseUrl: string): Promise<ScanBody> {
    const applicationId = await createApplication(baseUrl);
    return startScan(applicationId);
  }

  async function createApplication(baseUrl: string): Promise<string> {
    const created = await request(app.getHttpServer())
      .post('/applications')
      .send({
        name: `Findings ${randomUUID()}`,
        baseUrl,
      })
      .expect(201);
    const id = (created.body as { id: string }).id;
    createdApplicationIds.push(id);
    return id;
  }

  async function startScan(applicationId: string, parentScanId?: string): Promise<ScanBody> {
    const created = await request(app.getHttpServer())
      .post('/scans')
      .send({
        applicationId,
        maxPages: 3,
        maxDepth: 1,
        ...(parentScanId === undefined ? {} : { parentScanId }),
      })
      .expect(201);
    return waitForScan((created.body as ScanBody).id);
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
  if (url.startsWith('/broken')) {
    sendHtml(
      res,
      `<html>
        <head><title>Broken</title></head>
        <body>
          <button id="hidden" style="display:none">Hidden</button>
          <a href="/missing">Broken link</a>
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
