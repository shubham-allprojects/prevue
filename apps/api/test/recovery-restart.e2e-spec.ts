import { execSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { resolveRepoDataDir } from './recovery-test-env.js';

type ScanBody = {
  id: string;
  status: string;
  currentStage: string | null;
  progressPercent: number;
};

describe('API process restart recovery (e2e)', () => {
  const dataDir = resolveRepoDataDir('recovery-restart');
  const port = 3111;
  let server: Server;
  let origin: string;
  let child: ChildProcess | null = null;
  let prisma: PrismaClient;

  beforeAll(async () => {
    rmSync(dataDir.absolute, { recursive: true, force: true });
    mkdirSync(dataDir.absolute, { recursive: true });
    execSync('pnpm exec prisma migrate deploy', {
      cwd: resolve(import.meta.dirname, '..'),
      env: isolatedEnv(),
      stdio: 'pipe',
    });
    execSync('pnpm exec prisma generate', {
      cwd: resolve(import.meta.dirname, '..'),
      env: isolatedEnv(),
      stdio: 'pipe',
    });

    server = createServer((_req, res) => {
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(
          `<!doctype html><html><head><title>Restart</title></head><body><h1>Restart fixture</h1><a href="/about">About</a><button type="button">Continue</button></body></html>`,
        );
      }, 400);
    });
    await new Promise<void>((resolveListen) => {
      server.listen(0, '127.0.0.1', () => resolveListen());
    });
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    prisma = new PrismaClient({
      adapter: new PrismaBetterSqlite3({ url: dataDir.databaseUrl }),
    });
    await prisma.$connect();
  });

  afterAll(async () => {
    await stopApi();
    await prisma.$disconnect();
    await new Promise<void>((resolveClose, reject) => {
      server.close((error) => (error ? reject(error) : resolveClose()));
    });
    rmSync(dataDir.absolute, { recursive: true, force: true });
  });

  it('recovers an interrupted scan after a real API process restart without duplicate findings', async () => {
    await startApi();
    const application = await postJson<{ id: string }>('/applications', {
      name: `restart-${Date.now()}`,
      baseUrl: origin,
    });
    const created = await postJson<ScanBody>('/scans', {
      applicationId: application.id,
      mode: 'standard',
      maxPages: 2,
      executionTimeoutMs: 120000,
    });
    await waitForCheckpoint(created.id);

    const before = await prisma.scan.findUnique({
      where: { id: created.id },
      include: { findings: true, discoveredRoutes: true },
    });
    expect(before).not.toBeNull();
    expect(['queued', 'running', 'paused']).toContain(before?.status);
    const findingsBefore = before?.findings.map((finding) => finding.fingerprint) ?? [];
    const routesBefore = before?.discoveredRoutes.length ?? 0;
    const checkpointBefore = readCompletedPages(before?.configSnapshot ?? '');

    await stopApi();
    const interrupted = await prisma.scan.findUnique({ where: { id: created.id } });
    expect(['queued', 'running', 'paused']).toContain(interrupted?.status);

    await startApi();
    const recovered = await waitForTerminal(created.id);
    expect(['completed', 'failed']).toContain(recovered.status);
    expect(recovered.status).toBe('completed');

    const after = await prisma.scan.findUnique({
      where: { id: created.id },
      include: { findings: true, discoveredRoutes: true },
    });
    expect(after?.discoveredRoutes.length ?? 0).toBeGreaterThanOrEqual(routesBefore);
    const checkpointAfter = readCompletedPages(after?.configSnapshot ?? '');
    expect(checkpointAfter.length).toBeGreaterThanOrEqual(checkpointBefore.length);
    const fingerprints = after?.findings.map((finding) => finding.fingerprint) ?? [];
    expect(new Set(fingerprints).size).toBe(fingerprints.length);
    for (const fingerprint of findingsBefore) {
      expect(fingerprints).toContain(fingerprint);
    }
    const executions = await prisma.scan.count({
      where: { targetApplicationId: application.id },
    });
    expect(executions).toBe(1);
    const active = await prisma.scan.findMany({
      where: { status: { in: ['queued', 'running', 'paused'] } },
    });
    expect(active).toHaveLength(0);
  });

  async function startApi(): Promise<void> {
    child = spawn(process.execPath, ['dist/main.js'], {
      cwd: resolve(import.meta.dirname, '..'),
      env: isolatedEnv(),
      stdio: 'pipe',
    });
    await waitForHealth();
  }

  async function stopApi(): Promise<void> {
    if (child === null) {
      return;
    }
    const current = child;
    child = null;
    current.kill();
    await new Promise<void>((resolveExit) => {
      current.once('exit', () => resolveExit());
      setTimeout(() => {
        if (!current.killed) {
          current.kill('SIGKILL');
        }
        resolveExit();
      }, 3000);
    });
  }

  async function waitForHealth(): Promise<void> {
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      try {
        const response = await fetch(`http://localhost:${port}/scans?page=1&limit=1`);
        if (response.ok) {
          return;
        }
      } catch {
        // The API is still starting.
      }
      await delay(200);
    }
    throw new Error('Isolated API did not start.');
  }

  async function waitForCheckpoint(scanId: string): Promise<void> {
    const deadline = Date.now() + 45000;
    while (Date.now() < deadline) {
      const scan = await prisma.scan.findUnique({ where: { id: scanId } });
      const completedPages = readCompletedPages(scan?.configSnapshot ?? '');
      if (
        scan !== null &&
        (completedPages.length > 0 ||
          scan.progressPercent >= 20 ||
          (scan.currentStage !== null &&
            scan.currentStage !== 'queued' &&
            scan.currentStage !== 'discovery'))
      ) {
        return;
      }
      if (scan?.status === 'completed' || scan?.status === 'failed') {
        throw new Error('Scan finished before a restart checkpoint could be captured.');
      }
      await delay(150);
    }
    throw new Error('Scan did not persist a restart checkpoint.');
  }

  async function waitForTerminal(scanId: string): Promise<ScanBody> {
    const deadline = Date.now() + 120000;
    while (Date.now() < deadline) {
      const response = await fetch(`http://localhost:${port}/scans/${scanId}?view=status`);
      const scan = (await response.json()) as ScanBody;
      if (scan.status === 'completed' || scan.status === 'failed' || scan.status === 'cancelled') {
        return scan;
      }
      await delay(250);
    }
    throw new Error(`Scan ${scanId} did not finish after restart.`);
  }

  async function postJson<T>(path: string, body: unknown): Promise<T> {
    const response = await fetch(`http://localhost:${port}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      throw new Error(`POST ${path} failed with ${response.status}: ${await response.text()}`);
    }
    return (await response.json()) as T;
  }

  function isolatedEnv(): NodeJS.ProcessEnv {
    return {
      ...process.env,
      PORT: String(port),
      HOST: 'localhost',
      PREVUE_DATA_DIR: dataDir.relative,
      DATABASE_URL: dataDir.databaseUrl,
      AI_SCAN_SCRIPTED: '1',
    };
  }
});

function delay(ms: number): Promise<void> {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}

function readCompletedPages(configSnapshot: string): string[] {
  try {
    const parsed = JSON.parse(configSnapshot) as { completedPages?: Record<string, string[]> };
    return Object.values(parsed.completedPages ?? {}).flat();
  } catch {
    return [];
  }
}
