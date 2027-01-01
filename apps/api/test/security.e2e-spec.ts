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

const FIXTURE_SECRET = 'super-secret-value';
const FIXTURE_AWS_KEY = 'AKIAIOSFODNN7EXAMPLE';

type ScanBody = {
  id: string;
  status: string;
  failureReason: string | null;
  testResults: Array<{ checkId: string; target: string; outcome: string }>;
};

type FindingBody = {
  fingerprint: string;
  module: string;
  severity: string;
  title: string;
  rootCause: string | null;
  evidenceNotes: string[];
  reproductionSteps: string[];
  evidence: Array<{ relativePath: string; redacted: boolean }>;
};

describe('Security testing (e2e)', () => {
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

  it('records passing HTTP security checks on a hardened fixture', async () => {
    const scan = await runScan(`${origin}/secure`);
    expect(scan.status).toBe('completed');
    expect(
      scan.testResults.some(
        (result) => result.checkId === 'sec.tls.protocol' && result.outcome === 'untested',
      ),
    ).toBe(true);
    expect(
      scan.testResults.some(
        (result) => result.checkId === 'sec.headers.csp_missing' && result.outcome === 'pass',
      ),
    ).toBe(true);
    expect(
      scan.testResults.some(
        (result) => result.checkId === 'sec.cookie.httponly_missing' && result.outcome === 'pass',
      ),
    ).toBe(true);
    expect(
      scan.testResults.some(
        (result) => result.checkId === 'sec.mixed_content' && result.outcome === 'untested',
      ),
    ).toBe(true);

    const findings = await listAll<FindingBody>(app, '/findings', {
      scanId: scan.id,
      module: 'security',
    });
    expect(findings.every((finding) => finding.module === 'security')).toBe(true);
    expect(
      findings.some((finding) => finding.fingerprint.startsWith('sec.headers.csp_missing:')),
    ).toBe(false);
  });

  it('stores redacted findings for a misconfigured fixture and prevents duplicates', async () => {
    const scan = await runScan(`${origin}/insecure`);
    expect(scan.status).toBe('completed');
    expect(
      scan.testResults.some(
        (result) => result.checkId === 'sec.headers.csp_missing' && result.outcome === 'fail',
      ),
    ).toBe(true);
    expect(
      scan.testResults.some(
        (result) => result.checkId === 'sec.cookie.httponly_missing' && result.outcome === 'fail',
      ),
    ).toBe(true);
    expect(
      scan.testResults.some(
        (result) => result.checkId === 'sec.redirect.open' && result.outcome === 'fail',
      ),
    ).toBe(true);
    expect(
      scan.testResults.some(
        (result) => result.checkId === 'sec.dependency.vulnerable' && result.outcome === 'fail',
      ),
    ).toBe(true);
    expect(
      scan.testResults.some(
        (result) => result.checkId === 'sec.sensitive.credential' && result.outcome === 'fail',
      ),
    ).toBe(true);

    const findings = await listAll<FindingBody>(app, '/findings', {
      scanId: scan.id,
      module: 'security',
    });
    expect(findings.length).toBeGreaterThan(0);
    expect(
      findings.some((finding) => finding.severity === 'high' || finding.severity === 'medium'),
    ).toBe(true);
    expect(findings.every((finding) => finding.reproductionSteps.length > 0)).toBe(true);
    expect(new Set(findings.map((finding) => finding.fingerprint)).size).toBe(findings.length);

    const serialized = JSON.stringify(findings);
    expect(serialized).not.toContain(FIXTURE_SECRET);
    expect(serialized).not.toContain(FIXTURE_AWS_KEY);

    const withEvidence = findings.find((finding) => finding.evidence.length > 0);
    expect(withEvidence).toBeDefined();
    expect(existsSync(resolve(getEvidenceDir(), withEvidence!.evidence[0].relativePath))).toBe(
      true,
    );
    for (const finding of findings) {
      for (const item of finding.evidence) {
        const contents = readFileSync(resolve(getEvidenceDir(), item.relativePath), 'utf8');
        expect(contents).not.toContain(FIXTURE_SECRET);
        expect(contents).not.toContain(FIXTURE_AWS_KEY);
      }
    }

    const report = await request(app.getHttpServer()).get(`/scans/${scan.id}/report`).expect(200);
    const reportFindings = (
      report.body as { findings: Array<{ fingerprint: string; module: string }> }
    ).findings;
    expect(reportFindings.some((finding) => finding.module === 'security')).toBe(true);
  });

  async function runScan(baseUrl: string): Promise<ScanBody> {
    const createdApp = await request(app.getHttpServer())
      .post('/applications')
      .send({
        name: `Security ${randomUUID()}`,
        baseUrl,
      })
      .expect(201);
    const applicationId = (createdApp.body as { id: string }).id;
    createdApplicationIds.push(applicationId);

    const created = await request(app.getHttpServer())
      .post('/scans')
      .send({
        applicationId,
        maxPages: 4,
        maxDepth: 1,
        executionTimeoutMs: 120000,
      })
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

  if (url.startsWith('/package.json')) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"name":"fixture","dependencies":{"jquery":"1.8.3"}}');
    return;
  }
  if (url.startsWith('/package-lock.json')) {
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{"error":"missing"}');
    return;
  }
  if (url.startsWith('/out')) {
    res.writeHead(302, { location: 'https://example.com/phish' });
    res.end();
    return;
  }
  if (url.startsWith('/ok')) {
    sendHtml(res, '<html><head><title>OK</title></head><body>ok</body></html>', true);
    return;
  }
  if (url.startsWith('/insecure')) {
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'set-cookie': 'session=insecure-cookie; Path=/',
    });
    res.end(`<html>
      <head><title>Insecure</title></head>
      <body>
        <a href="/out">Out</a>
        <a href="https://example.com/docs">Docs</a>
        <script src="/jquery-1.8.3.min.js"></script>
        <p>password=${FIXTURE_SECRET}</p>
        <p>${FIXTURE_AWS_KEY}</p>
      </body>
    </html>`);
    return;
  }
  if (url.startsWith('/jquery-1.8.3.min.js')) {
    res.writeHead(200, { 'content-type': 'application/javascript' });
    res.end('/* jquery 1.8.3 */');
    return;
  }

  sendHtml(
    res,
    `<html>
      <head><title>Secure</title></head>
      <body>
        <a href="/ok">OK</a>
        <button id="go">Go</button>
      </body>
    </html>`,
    true,
    'session=ok; Path=/; HttpOnly; SameSite=Lax',
  );
}

function sendHtml(res: ServerResponse, html: string, hardened: boolean, cookie?: string): void {
  const headers: Record<string, string> = { 'content-type': 'text/html; charset=utf-8' };
  if (hardened) {
    headers['content-security-policy'] = "default-src 'self'";
    headers['x-content-type-options'] = 'nosniff';
    headers['x-frame-options'] = 'DENY';
    headers['referrer-policy'] = 'no-referrer';
    headers['permissions-policy'] = 'camera=()';
  }
  if (cookie !== undefined) {
    headers['set-cookie'] = cookie;
  }
  res.writeHead(200, headers);
  res.end(html);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolveDelay) => {
    setTimeout(resolveDelay, ms);
  });
}
