import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { getEvidenceDir } from '../src/database/storage-paths.js';
import { FindingsService } from '../src/findings/findings.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { ScansService } from '../src/scans/scans.service.js';

type ScanBody = {
  id: string;
  status: string;
  currentStage: string | null;
  testResults: Array<{ checkId: string; target: string; outcome: string }>;
};

type FindingBody = {
  fingerprint: string;
  classification: string;
  module: string;
  severity: string;
  assumptions: string[];
  evidence: Array<{ type: string; relativePath: string }>;
};

describe('Accessibility testing (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let scansService: ScansService;
  let findingsService: FindingsService;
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
    findingsService = app.get(FindingsService);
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

  it('passes an accessible fixture and records WCAG violations for an inaccessible fixture', async () => {
    const accessible = await runScan(`${origin}/accessible`);
    expect(accessible.status).toBe('completed');
    expect(
      accessible.testResults.some((result) => result.checkId === 'a11y.audit' && result.outcome === 'pass'),
    ).toBe(true);

    const inaccessible = await runScan(`${origin}/inaccessible`);
    expect(inaccessible.status).toBe('completed');
    expect(
      inaccessible.testResults.some(
        (result) => result.checkId.startsWith('a11y.') && result.checkId !== 'a11y.audit' && result.outcome === 'fail',
      ),
    ).toBe(true);
    expect(
      inaccessible.testResults.some(
        (result) =>
          result.checkId === 'a11y.image-alt' ||
          result.checkId === 'a11y.html-has-lang' ||
          result.checkId === 'a11y.button-name' ||
          result.checkId === 'a11y.label',
      ),
    ).toBe(true);

    const findings = (
      await request(app.getHttpServer())
        .get('/findings')
        .query({ scanId: inaccessible.id, module: 'accessibility' })
        .expect(200)
    ).body as FindingBody[];
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((finding) => finding.classification === 'confirmed_defect')).toBe(true);
    expect(findings.every((finding) => finding.assumptions.some((item) => item.includes('WCAG')))).toBe(true);
    const fingerprints = findings.map((finding) => finding.fingerprint);
    expect(new Set(fingerprints).size).toBe(fingerprints.length);

    const withEvidence = findings.find((finding) => finding.evidence.some((item) => item.type === 'snapshot'));
    expect(withEvidence).toBeDefined();
    const snapshot = withEvidence?.evidence.find((item) => item.type === 'snapshot');
    expect(snapshot).toBeDefined();
    expect(existsSync(resolve(getEvidenceDir(), snapshot!.relativePath))).toBe(true);
    const payload = JSON.parse(readFileSync(resolve(getEvidenceDir(), snapshot!.relativePath), 'utf8')) as {
      selector: string;
      help: string;
      helpUrl: string;
      standards: string[];
      impact: string | null;
      screenshotPath: string | null;
    };
    expect(payload.selector.length).toBeGreaterThan(0);
    expect(payload.help.length).toBeGreaterThan(0);
    expect(payload.helpUrl.length).toBeGreaterThan(0);
    expect(payload.standards.length).toBeGreaterThan(0);
    expect(payload.screenshotPath).toBeTruthy();
    expect(existsSync(resolve(getEvidenceDir(), payload.screenshotPath!))).toBe(true);

    const screenshots = await prisma.evidence.findMany({
      where: { scanId: inaccessible.id, type: 'screenshot' },
    });
    expect(screenshots.some((item) => item.relativePath.includes('a11y-'))).toBe(true);
  });

  it('keeps accessibility fingerprints stable across repeated scans', async () => {
    const applicationId = await createApplication(`${origin}/inaccessible`);
    const first = await startScan(applicationId);
    const second = await startScan(applicationId, first.id);
    expect(second.status).toBe('completed');

    const firstFindings = (
      await request(app.getHttpServer())
        .get('/findings')
        .query({ scanId: first.id, module: 'accessibility' })
        .expect(200)
    ).body as FindingBody[];
    const body = await findingsService.compare({ scanId: second.id, baselineScanId: first.id });
    expect(firstFindings.length).toBeGreaterThan(0);
    expect(body.persistent.some((finding) => finding.module === 'accessibility')).toBe(true);
  });

  it('cancels accessibility testing and closes the browser', async () => {
    const applicationId = await createApplication(`${origin}/cancel`);
    const created = await request(app.getHttpServer())
      .post('/scans')
      .send({ applicationId, navigationTimeoutMs: 15000, executionTimeoutMs: 30000, maxPages: 5, maxDepth: 2 })
      .expect(201);

    const scanId = (created.body as ScanBody).id;
    await waitForStage(scanId, 'accessibility');

    const cancelled = await request(app.getHttpServer()).post(`/scans/${scanId}/cancel`).expect(201);
    expect((cancelled.body as ScanBody).status).toBe('cancelled');
    expect(scansService.isBrowserOpen()).toBe(false);
  });

  async function runScan(baseUrl: string): Promise<ScanBody> {
    const applicationId = await createApplication(baseUrl);
    return startScan(applicationId);
  }

  async function createApplication(baseUrl: string): Promise<string> {
    const created = await request(app.getHttpServer())
      .post('/applications')
      .send({
        name: `A11y ${randomUUID()}`,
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

  async function waitForStage(id: string, stage: string): Promise<void> {
    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      const response = await request(app.getHttpServer()).get(`/scans/${id}`).expect(200);
      const body = response.body as ScanBody;
      if (body.currentStage === stage || body.status === 'cancelled' || body.status === 'completed') {
        return;
      }
      await delay(50);
    }
    throw new Error(`Scan ${id} did not reach the ${stage} stage.`);
  }
});

function handleFixtureRequest(req: IncomingMessage, res: ServerResponse): void {
  const url = req.url ?? '/';

  if (url.startsWith('/slow')) {
    setTimeout(() => {
      sendHtml(res, '<html lang="en"><head><title>Slow</title></head><body><h1>Slow</h1></body></html>');
    }, 4000);
    return;
  }

  if (url.startsWith('/cancel')) {
    sendHtml(
      res,
      '<html lang="en"><head><title>Cancel</title></head><body><h1>Cancel</h1><a href="/slow">Slow</a></body></html>',
    );
    return;
  }

  if (url.startsWith('/inaccessible')) {
    sendHtml(
      res,
      `<html>
        <head><title></title></head>
        <body>
          <img src="/missing.png" />
          <input id="email" />
          <button></button>
        </body>
      </html>`,
    );
    return;
  }

  sendHtml(
    res,
    `<html lang="en">
      <head><title>Accessible fixture</title></head>
      <body>
        <main>
          <h1>Accessible fixture</h1>
          <img src="/logo.svg" alt="Fixture logo" />
          <label for="name">Name</label>
          <input id="name" name="name" />
          <button type="button">Save</button>
        </main>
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
