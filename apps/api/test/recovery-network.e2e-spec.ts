import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { execSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import request from 'supertest';
import { App } from 'supertest/types.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { resolveRepoDataDir } from './recovery-test-env.js';

type ScanBody = {
  id: string;
  status: string;
  currentStage: string | null;
  progressPercent: number;
  failureReason: string | null;
  retryable?: boolean;
};

describe('Network interruption recovery (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let server: Server;
  let origin: string;
  let fixturePort = 0;
  const dataDir = resolveRepoDataDir('recovery-network');
  let accepting = true;
  let hangMs = 0;
  let fixtureHits = 0;
  let fixtureClose: Promise<void> | null = null;
  const originalEnv = {
    PREVUE_DATA_DIR: process.env.PREVUE_DATA_DIR,
    DATABASE_URL: process.env.DATABASE_URL,
    AI_SCAN_SCRIPTED: process.env.AI_SCAN_SCRIPTED,
  };

  beforeAll(async () => {
    process.env.PREVUE_DATA_DIR = dataDir.relative;
    process.env.DATABASE_URL = dataDir.databaseUrl;
    process.env.AI_SCAN_SCRIPTED = '1';
    rmSync(dataDir.absolute, { recursive: true, force: true });
    mkdirSync(dataDir.absolute, { recursive: true });
    execSync('pnpm exec prisma migrate deploy', {
      cwd: resolve(import.meta.dirname, '..'),
      env: process.env,
      stdio: 'pipe',
    });

    server = createFixtureServer();
    fixturePort = await listenFixture(server, 0);
    origin = `http://127.0.0.1:${fixturePort}`;

    const { AppModule } = await import('../src/app.module.js');
    const { PrismaService: PrismaServiceClass } = await import('../src/prisma/prisma.service.js');
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaServiceClass);
  });

  afterEach(async () => {
    hangMs = 0;
    await restoreConnectivity();
    const active = await prisma.scan.findMany({
      where: { status: { in: ['queued', 'running', 'paused'] } },
    });
    for (const scan of active) {
      await request(app.getHttpServer())
        .post(`/scans/${scan.id}/cancel`)
        .catch(() => undefined);
    }
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect().catch(() => undefined);
    server.closeAllConnections?.();
    await closeFixture(server);
    rmSync(dataDir.absolute, { recursive: true, force: true });
    restoreEnv(originalEnv);
  });

  it('retries a real connection interruption with backoff and finishes after connectivity returns', async () => {
    hangMs = 0;
    fixtureHits = 0;
    await restoreConnectivity();
    const applicationId = await createApplication(origin);
    const created = await request(app.getHttpServer())
      .post('/scans')
      .send({ applicationId, mode: 'standard', maxPages: 2, executionTimeoutMs: 120000 })
      .expect(201);
    const scanId = (created.body as ScanBody).id;
    await waitForDiscoveryCheckpoint(scanId);

    const before = await prisma.scan.findUnique({ where: { id: scanId } });
    const checkpointBefore = readSnapshot(before?.configSnapshot);
    const findingsBefore = await prisma.finding.findMany({ where: { scanId } });

    await interruptConnectivity();
    await expect(fetch(origin)).rejects.toThrow();
    const retry = await waitForRetry(scanId);
    expect(retry.retryCount).toBeGreaterThanOrEqual(1);

    await restoreConnectivity();
    const finished = await waitForScan(scanId);
    expect(finished.status).toBe('completed');

    const after = await prisma.scan.findUnique({ where: { id: scanId } });
    const checkpointAfter = readSnapshot(after?.configSnapshot);
    expect(checkpointAfter.completedPages.discovery?.length ?? 0).toBeGreaterThanOrEqual(
      checkpointBefore.completedPages.discovery?.length ?? 0,
    );
    const findingsAfter = await prisma.finding.findMany({ where: { scanId } });
    const beforeFingerprints = findingsBefore.map((finding) => finding.fingerprint);
    const afterFingerprints = findingsAfter.map((finding) => finding.fingerprint);
    for (const fingerprint of beforeFingerprints) {
      expect(afterFingerprints).toContain(fingerprint);
    }
    expect(new Set(afterFingerprints).size).toBe(afterFingerprints.length);
  });

  it('retries a real navigation timeout and continues after the fixture responds again', async () => {
    hangMs = 0;
    fixtureHits = 0;
    await restoreConnectivity();
    const applicationId = await createApplication(`${origin}/timeout`);
    const created = await request(app.getHttpServer())
      .post('/scans')
      .send({
        applicationId,
        mode: 'standard',
        maxPages: 1,
        navigationTimeoutMs: 1000,
        executionTimeoutMs: 120000,
      })
      .expect(201);
    const scanId = (created.body as ScanBody).id;
    await waitForDiscoveryCheckpoint(scanId);

    hangMs = 4000;
    await waitForRetry(scanId);
    hangMs = 0;
    const finished = await waitForScan(scanId);
    expect(finished.status).toBe('completed');
  });

  it('fails after exhausted connection retries and exposes Retry Scan', async () => {
    hangMs = 0;
    fixtureHits = 0;
    await restoreConnectivity();
    const applicationId = await createApplication(`${origin}/retry`);
    const created = await request(app.getHttpServer())
      .post('/scans')
      .send({
        applicationId,
        mode: 'standard',
        maxPages: 1,
        navigationTimeoutMs: 1000,
        executionTimeoutMs: 60000,
      })
      .expect(201);
    const scanId = (created.body as ScanBody).id;
    await waitForDiscoveryCheckpoint(scanId);
    const interruptedAt = Date.now();
    await interruptConnectivity();
    await expect(fetch(origin)).rejects.toThrow();
    const failed = await waitForScan(scanId, 90000);
    expect(failed.status).toBe('failed');
    expect(Date.now() - interruptedAt).toBeGreaterThanOrEqual(6000);

    const failedDetails = await request(app.getHttpServer()).get(`/scans/${scanId}`).expect(200);
    expect((failedDetails.body as ScanBody).retryable).toBe(true);
    const snapshot = readSnapshot(
      (await prisma.scan.findUnique({ where: { id: scanId } }))?.configSnapshot,
    );
    expect(snapshot.retryCount).toBe(3);

    await restoreConnectivity();
    const retried = await request(app.getHttpServer()).post(`/scans/${scanId}/retry`).expect(201);
    expect(['queued', 'running', 'completed']).toContain((retried.body as ScanBody).status);
    const finished = await waitForScan(scanId);
    expect(finished.status).toBe('completed');
  });

  async function createApplication(baseUrl: string): Promise<string> {
    const created = await request(app.getHttpServer())
      .post('/applications')
      .send({ name: `recovery-${Date.now()}`, baseUrl })
      .expect(201);
    return (created.body as { id: string }).id;
  }

  async function waitForScan(id: string, timeoutMs = 120000): Promise<ScanBody> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const response = await request(app.getHttpServer())
        .get(`/scans/${id}?view=status`)
        .expect(200);
      const scan = response.body as ScanBody;
      if (scan.status === 'completed' || scan.status === 'failed' || scan.status === 'cancelled') {
        return scan;
      }
      await delay(200);
    }
    throw new Error(`Scan ${id} did not finish.`);
  }

  async function waitForDiscoveryCheckpoint(id: string): Promise<void> {
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
      const scan = await prisma.scan.findUnique({ where: { id } });
      const snapshot = readSnapshot(scan?.configSnapshot);
      if ((snapshot.completedPages.discovery?.length ?? 0) > 0) {
        return;
      }
      if (scan?.status === 'completed' || scan?.status === 'failed') {
        throw new Error(`Scan ${id} finished before a discovery checkpoint was stored.`);
      }
      await delay(100);
    }
    throw new Error(`Scan ${id} did not persist a discovery checkpoint.`);
  }

  async function waitForRetry(id: string): Promise<{ retryCount: number; at: number }> {
    const deadline = Date.now() + 45000;
    while (Date.now() < deadline) {
      const scan = await prisma.scan.findUnique({ where: { id } });
      const snapshot = readSnapshot(scan?.configSnapshot);
      if (snapshot.retryCount >= 1) {
        return { retryCount: snapshot.retryCount, at: Date.now() };
      }
      if (scan?.status === 'failed' || scan?.status === 'completed') {
        throw new Error(
          `Scan ${id} ended as ${scan.status} at ${scan.currentStage} before an automatic retry. Snapshot: ${scan.configSnapshot}`,
        );
      }
      await delay(150);
    }
    throw new Error(`Scan ${id} did not record an automatic retry.`);
  }

  function createFixtureServer(): Server {
    return createServer((req, res) =>
      handleFixture(
        req,
        res,
        () => accepting,
        () => hangMs,
        () => {
          fixtureHits += 1;
          return fixtureHits;
        },
      ),
    );
  }

  async function interruptConnectivity(): Promise<void> {
    accepting = false;
    server.closeAllConnections?.();
    fixtureClose = closeFixture(server);
    await delay(50);
  }

  async function restoreConnectivity(): Promise<void> {
    accepting = true;
    hangMs = 0;
    if (fixtureClose !== null) {
      await fixtureClose;
      fixtureClose = null;
    }
    if (server.listening) {
      return;
    }
    server = createFixtureServer();
    fixturePort = await listenFixture(server, fixturePort);
  }
});

function handleFixture(
  requestMessage: IncomingMessage,
  response: ServerResponse,
  isAccepting: () => boolean,
  hang: () => number,
  nextHit: () => number,
): void {
  if (!isAccepting()) {
    requestMessage.socket.destroy();
    return;
  }
  nextHit();
  const wait = hang();
  setTimeout(() => {
    if (response.writableEnded) {
      return;
    }
    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store, no-cache, must-revalidate',
      pragma: 'no-cache',
    });
    response.end(
      `<!doctype html><html><head><title>Recovery</title></head><body><h1>Recovery fixture</h1><a href="/next">Next</a></body></html>`,
    );
  }, wait);
}

function listenFixture(server: Server, port: number): Promise<number> {
  return new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolveListen((server.address() as AddressInfo).port);
    });
  });
}

function closeFixture(server: Server): Promise<void> {
  return new Promise((resolveClose, reject) => {
    if (!server.listening) {
      resolveClose();
      return;
    }
    server.closeAllConnections?.();
    server.close((error) => (error ? reject(error) : resolveClose()));
  });
}

function readSnapshot(configSnapshot: unknown): {
  retryCount: number;
  completedPages: Record<string, string[]>;
} {
  if (typeof configSnapshot !== 'string') {
    return { retryCount: 0, completedPages: {} };
  }
  try {
    const parsed = JSON.parse(configSnapshot) as {
      retryCount?: number;
      completedPages?: Record<string, string[]>;
    };
    return {
      retryCount: typeof parsed.retryCount === 'number' ? parsed.retryCount : 0,
      completedPages: parsed.completedPages ?? {},
    };
  } catch {
    return { retryCount: 0, completedPages: {} };
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}

function restoreEnv(original: Record<string, string | undefined>): void {
  for (const [key, value] of Object.entries(original)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}
