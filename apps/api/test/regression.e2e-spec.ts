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
};

type FindingBody = {
  fingerprint: string;
  status: string;
  comparison: string | null;
  evidence: Array<{ relativePath: string }>;
};

type RegressionBody = {
  scanId: string;
  baselineScanId: string | null;
  introduced: Array<{ fingerprint: string; changeClass: string }>;
  persistent: Array<{ fingerprint: string }>;
  resolved: Array<{ fingerprint: string }>;
  reopened: Array<{ fingerprint: string }>;
  regressions: Array<{ fingerprint: string; changeClass: string }>;
  expectedChanges: Array<{ kind?: string; change?: string; fingerprint?: string; changeClass?: string }>;
  routes: { added: string[]; removed: string[]; changed: Array<{ url: string }> };
  elements: { added: string[]; removed: string[] };
  newlyBroken: Array<{ checkId: string; category: string; classification: string }>;
  history: {
    baselineFindingFingerprints: string[];
    currentFindingFingerprints: string[];
    baselineEvidenceCount: number;
    baselineEvidencePreserved: boolean;
    currentEvidencePreserved: boolean;
  };
};

type ReportBody = {
  scanId: string;
  verdict: string;
  counts: { findings: number; persistent: number; resolved: number; regressions: number };
  findings: Array<{ fingerprint: string }>;
  regression: RegressionBody | null;
};

const fixture = {
  mode: 'working' as 'working' | 'clean' | 'regressed' | 'expanded',
};

describe('Regression testing (e2e)', () => {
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
    fixture.mode = 'working';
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

  it('classifies introduced, persistent, resolved and reopened defects', async () => {
    fixture.mode = 'working';
    const applicationId = await createApplication();
    const first = await startScan(applicationId);
    expect(first.status).toBe('completed');

    const firstReport = await request(app.getHttpServer()).get(`/scans/${first.id}/report`).expect(200);
    const firstReportBody = firstReport.body as ReportBody;
    expect(firstReportBody.scanId).toBe(first.id);
    expect(['ready', 'ready_with_warnings', 'not_ready']).toContain(firstReportBody.verdict);
    expect(firstReportBody.regression).toBeNull();
    expect(firstReportBody.findings.some((finding) => finding.fingerprint.startsWith('console.error:'))).toBe(
      true,
    );

    const firstSummary = (
      await request(app.getHttpServer()).get('/regressions/summary').query({ scanId: first.id }).expect(200)
    ).body as RegressionBody;
    expect(firstSummary.baselineScanId).toBeNull();
    expect(firstSummary.introduced.some((finding) => finding.fingerprint.startsWith('console.error:'))).toBe(
      true,
    );

    const second = await startScan(applicationId, first.id);
    expect(second.status).toBe('completed');
    const persistentSummary = (
      await request(app.getHttpServer()).get('/regressions/summary').query({ scanId: second.id }).expect(200)
    ).body as RegressionBody;
    expect(persistentSummary.baselineScanId).toBe(first.id);
    expect(persistentSummary.persistent.some((finding) => finding.fingerprint.startsWith('console.error:'))).toBe(
      true,
    );

    const secondReport = (
      await request(app.getHttpServer()).get(`/scans/${second.id}/report`).expect(200)
    ).body as ReportBody;
    expect(secondReport.regression?.baselineScanId).toBe(first.id);
    expect(secondReport.counts.persistent).toBeGreaterThan(0);

    fixture.mode = 'clean';
    const third = await startScan(applicationId, second.id);
    expect(third.status).toBe('completed');
    const resolvedSummary = (
      await request(app.getHttpServer()).get('/regressions/summary').query({ scanId: third.id }).expect(200)
    ).body as RegressionBody;
    expect(resolvedSummary.resolved.some((finding) => finding.fingerprint.startsWith('console.error:'))).toBe(true);

    fixture.mode = 'working';
    const fourth = await startScan(applicationId, third.id);
    expect(fourth.status).toBe('completed');
    const reopenedSummary = (
      await request(app.getHttpServer())
        .get('/regressions/summary')
        .query({ scanId: fourth.id, baselineScanId: second.id })
        .expect(200)
    ).body as RegressionBody;
    expect(reopenedSummary.reopened.some((finding) => finding.fingerprint.startsWith('console.error:'))).toBe(
      true,
    );

    const firstEvidence = await prisma.evidence.findMany({ where: { scanId: first.id } });
    expect(firstEvidence.length).toBeGreaterThan(0);
    expect(firstEvidence.every((item) => existsSync(resolve(getEvidenceDir(), item.relativePath)))).toBe(true);
    expect(reopenedSummary.history.baselineEvidencePreserved).toBe(true);
    expect(reopenedSummary.history.baselineFindingFingerprints.length).toBeGreaterThan(0);
    expect(reopenedSummary.history.currentFindingFingerprints.length).toBeGreaterThan(0);
  });

  it('detects route, element and newly broken interaction changes', async () => {
    fixture.mode = 'working';
    const applicationId = await createApplication();
    const first = await startScan(applicationId);
    expect(first.status).toBe('completed');

    fixture.mode = 'expanded';
    const second = await startScan(applicationId, first.id);
    expect(second.status).toBe('completed');
    const changed = (
      await request(app.getHttpServer()).get('/regressions/summary').query({ scanId: second.id }).expect(200)
    ).body as RegressionBody;
    expect(changed.routes.added.some((url) => url.includes('/new'))).toBe(true);
    expect(changed.elements.added.length).toBeGreaterThan(0);
    expect(changed.expectedChanges.some((item) => item.kind === 'route' && item.change === 'added')).toBe(true);

    fixture.mode = 'regressed';
    const third = await startScan(applicationId, second.id);
    expect(third.status).toBe('completed');
    const broken = (
      await request(app.getHttpServer()).get('/regressions/summary').query({ scanId: third.id }).expect(200)
    ).body as RegressionBody;
    expect(
      broken.newlyBroken.some(
        (item) => item.classification === 'regression' && item.category === 'navigation',
      ),
    ).toBe(true);
    expect(
      broken.newlyBroken.some((item) => item.classification === 'regression' && item.category === 'form'),
    ).toBe(true);
    expect(
      broken.newlyBroken.some((item) => item.classification === 'regression' && item.category === 'api'),
    ).toBe(true);
    expect(broken.regressions.length).toBeGreaterThan(0);

    const firstFindings = (
      await request(app.getHttpServer()).get('/findings').query({ scanId: first.id }).expect(200)
    ).body as FindingBody[];
    const withEvidence = firstFindings.find((finding) => finding.evidence.length > 0);
    expect(withEvidence).toBeDefined();
    expect(existsSync(resolve(getEvidenceDir(), withEvidence!.evidence[0].relativePath))).toBe(true);
  });

  async function createApplication(): Promise<string> {
    const created = await request(app.getHttpServer())
      .post('/applications')
      .send({
        name: `Regression ${randomUUID()}`,
        baseUrl: `${origin}/`,
        apiBaseUrl: origin,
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
        maxPages: 4,
        maxDepth: 1,
        executionTimeoutMs: 120000,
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
  if (url.startsWith('/api/items')) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"items":[]}');
    return;
  }
  if (url.startsWith('/api-fail')) {
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end('{"error":true}');
    return;
  }
  if (url.startsWith('/new')) {
    sendHtml(
      res,
      `<html>
        <head><title>New</title></head>
        <body>
          <button id="extra">Extra</button>
          <a href="/">Home</a>
        </body>
      </html>`,
    );
    return;
  }

  if (fixture.mode === 'clean') {
    sendHtml(res, pageHtml({ defect: false, broken: false, extra: false }));
    return;
  }
  if (fixture.mode === 'regressed') {
    sendHtml(res, pageHtml({ defect: true, broken: true, extra: false }));
    return;
  }
  if (fixture.mode === 'expanded') {
    sendHtml(res, pageHtml({ defect: true, broken: false, extra: true }));
    return;
  }
  sendHtml(res, pageHtml({ defect: true, broken: false, extra: false }));
}

function pageHtml(options: { defect: boolean; broken: boolean; extra: boolean }): string {
  const link = options.broken ? '/missing' : '/ok';
  const api = options.broken ? '/api-fail' : '/api/items';
  const formAttrs = options.broken ? 'novalidate action="/ok"' : 'action="/ok"';
  return `<html>
    <head><title>Working</title></head>
    <body>
      <button id="go" onclick="document.getElementById('status').textContent='done'">Go</button>
      <div id="status">idle</div>
      <a href="${link}">Next</a>
      ${options.extra ? '<a href="/new">New</a><button id="added">Added</button>' : ''}
      <form id="signup" ${formAttrs}>
        <input name="email" required />
        <button type="submit">Join</button>
      </form>
      <script>
        ${options.defect ? "console.error('stable-defect');" : ''}
        fetch('${api}');
      </script>
    </body>
  </html>`;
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
