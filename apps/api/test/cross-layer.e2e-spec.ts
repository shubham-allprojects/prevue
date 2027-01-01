import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import request from 'supertest';
import { readScanDetails } from './list-page.js';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { getEvidenceDir } from '../src/database/storage-paths.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { ScansService } from '../src/scans/scans.service.js';
import { deleteScansForApplications } from './cleanup-scans.js';

type ScanBody = {
  id: string;
  status: string;
  currentStage: string | null;
  progressPercent: number;
  testResults: Array<{ checkId: string; target: string; outcome: string }>;
};

describe('Cross-layer verification (e2e)', () => {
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

  it('records a passing cross-layer result for a successful frontend and backend interaction', async () => {
    const scan = await runScan(`${origin}/working`);
    expect(scan.status).toBe('completed');
    expect(scan.currentStage).toBe('completed');
    expect(scan.progressPercent).toBe(100);
    expect(
      scan.testResults.some(
        (result) => result.checkId === 'flow.ui_action_api_failed' && result.outcome === 'pass',
      ),
    ).toBe(true);
    expect(
      scan.testResults.some(
        (result) => result.checkId === 'flow.persistence_failed' && result.outcome === 'pass',
      ),
    ).toBe(true);

    const findings = await prisma.finding.findMany({
      where: { scanId: scan.id, module: 'cross_layer' },
    });
    expect(findings.some((finding) => finding.classification === 'confirmed_defect')).toBe(false);
  });

  it('detects false success, correlated failures, evidence links and unique fingerprints', async () => {
    const scan = await runScan(`${origin}/false-success`);
    expect(scan.status).toBe('completed');
    expect(
      scan.testResults.some(
        (result) => result.checkId === 'flow.ui_success_api_failed' && result.outcome === 'fail',
      ),
    ).toBe(true);
    expect(
      scan.testResults.some(
        (result) => result.checkId === 'flow.persistence_failed' && result.outcome === 'fail',
      ),
    ).toBe(true);
    expect(
      scan.testResults.some(
        (result) => result.checkId === 'flow.correlated_failures' && result.outcome === 'fail',
      ),
    ).toBe(true);

    const findings = await prisma.finding.findMany({
      where: { scanId: scan.id, module: 'cross_layer' },
      include: { evidence: true },
    });
    expect(findings.length).toBeGreaterThan(0);
    const fingerprints = findings.map((finding) => finding.fingerprint);
    expect(new Set(fingerprints).size).toBe(fingerprints.length);
    expect(findings.some((finding) => finding.classification === 'confirmed_defect')).toBe(true);

    const falseSuccess = findings.find((finding) =>
      finding.fingerprint.startsWith('flow.ui_success_api_failed:'),
    );
    expect(falseSuccess).toBeDefined();
    expect(falseSuccess?.evidence.length).toBeGreaterThan(0);
    expect(falseSuccess?.evidence.some((item) => item.type === 'correlation')).toBe(true);
    expect(
      falseSuccess?.evidence.some((item) => item.type === 'screenshot' || item.type === 'snapshot'),
    ).toBe(true);

    const correlation = falseSuccess?.evidence.find((item) => item.type === 'correlation');
    expect(correlation).toBeDefined();
    const payload = JSON.parse(
      readFileSync(resolve(getEvidenceDir(), correlation!.relativePath), 'utf8'),
    ) as {
      steps: string[];
      requests: Array<{ method: string; status: number | null }>;
    };
    expect(payload.steps.length).toBeGreaterThan(0);
    expect(payload.requests.some((item) => item.method === 'POST' && item.status === 500)).toBe(
      true,
    );
  });

  it('records a confirmed persistence failure when the UI reports an error and the save request fails', async () => {
    const scan = await runScan(`${origin}/persist-fail`);
    expect(scan.status).toBe('completed');
    expect(
      scan.testResults.some(
        (result) => result.checkId === 'flow.persistence_failed' && result.outcome === 'fail',
      ),
    ).toBe(true);
    expect(
      scan.testResults.some(
        (result) => result.checkId === 'flow.ui_success_api_failed' && result.outcome === 'fail',
      ),
    ).toBe(false);

    const findings = await prisma.finding.findMany({
      where: { scanId: scan.id, module: 'cross_layer', classification: 'confirmed_defect' },
    });
    expect(
      findings.some((finding) => finding.fingerprint.startsWith('flow.persistence_failed:')),
    ).toBe(true);
  });

  it('marks a success message without an API request as a potential incomplete interaction', async () => {
    const scan = await runScan(`${origin}/incomplete`);
    expect(scan.status).toBe('completed');
    expect(
      scan.testResults.some(
        (result) =>
          result.checkId === 'flow.incomplete_interaction' && result.outcome === 'potential_issue',
      ),
    ).toBe(true);
    expect(
      scan.testResults.some(
        (result) => result.checkId === 'flow.persistence_failed' && result.outcome === 'fail',
      ),
    ).toBe(false);

    const findings = await prisma.finding.findMany({
      where: { scanId: scan.id, module: 'cross_layer' },
    });
    expect(findings.some((finding) => finding.classification === 'potential_issue')).toBe(true);
    expect(
      findings.some((finding) => finding.fingerprint.startsWith('flow.persistence_failed:')),
    ).toBe(false);
  });

  async function runScan(baseUrl: string): Promise<ScanBody> {
    const createdApp = await request(app.getHttpServer())
      .post('/applications')
      .send({
        name: `Cross ${randomUUID()}`,
        baseUrl,
        apiBaseUrl: origin,
      })
      .expect(201);
    const applicationId = (createdApp.body as { id: string }).id;
    createdApplicationIds.push(applicationId);

    const created = await request(app.getHttpServer())
      .post('/scans')
      .send({ applicationId, maxPages: 3, maxDepth: 1 })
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
  const method = req.method ?? 'GET';

  if (url.startsWith('/api/save-ok') && method === 'POST') {
    sendJson(res, 200, { id: 1, saved: true });
    return;
  }
  if (url.startsWith('/api/save') && method === 'POST') {
    sendJson(res, 500, { error: true });
    return;
  }
  if (url.startsWith('/api/ok')) {
    sendJson(res, 200, { id: 1, name: 'ok' });
    return;
  }

  if (url.startsWith('/false-success')) {
    sendHtml(
      res,
      `<html><head><title>False Success</title></head><body>
        <button id="save">Save</button>
        <div id="status">idle</div>
        <script>
          document.getElementById('save').addEventListener('click', async () => {
            console.error('save failed');
            await fetch('/api/save', { method: 'POST' });
            document.getElementById('status').textContent = 'Saved successfully';
          });
        </script>
      </body></html>`,
    );
    return;
  }

  if (url.startsWith('/persist-fail')) {
    sendHtml(
      res,
      `<html><head><title>Persist Fail</title></head><body>
        <button id="save">Save</button>
        <div id="status">idle</div>
        <script>
          document.getElementById('save').addEventListener('click', async () => {
            const response = await fetch('/api/save', { method: 'POST' });
            document.getElementById('status').textContent = response.ok ? 'Saved successfully' : 'Error: failed to save';
          });
        </script>
      </body></html>`,
    );
    return;
  }

  if (url.startsWith('/incomplete')) {
    sendHtml(
      res,
      `<html><head><title>Incomplete</title></head><body>
        <button id="save" onclick="document.getElementById('status').textContent='Saved successfully'">Save</button>
        <div id="status">idle</div>
      </body></html>`,
    );
    return;
  }

  sendHtml(
    res,
    `<html><head><title>Working</title></head><body>
      <button id="save">Save</button>
      <div id="status">idle</div>
      <script>
        document.getElementById('save').addEventListener('click', async () => {
          const response = await fetch('/api/save-ok', { method: 'POST' });
          document.getElementById('status').textContent = response.ok ? 'Saved successfully' : 'Error: failed to save';
        });
      </script>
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
