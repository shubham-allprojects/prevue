import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execFileSync, execSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { InstanceLock, InstanceLockedError } from '../src/database/instance-lock.js';
import { DiscoveryService } from '../src/discovery/discovery.service.js';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { ScansService } from '../src/scans/scans.service.js';
import { resolveRepoDataDir } from './recovery-test-env.js';

const API_ROOT = resolve(import.meta.dirname, '..');
const ACTIVE = ['queued', 'running', 'paused'] as const;

// Windows delivers Ctrl+C to a whole console, so each API process gets its own one there.
const WINDOWS = process.platform === 'win32';
const POWERSHELL = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'];
const CONSOLE_SCRIPT = resolve(import.meta.dirname, 'setup/windows-console.ps1');

type Api = {
  child: ChildProcess;
  port: number;
  output: () => string;
  exited: Promise<number | null>;
};
type ScanBody = { id: string; status: string; failureReason: string | null };

describe('API process ownership and shutdown (e2e)', () => {
  let site: Server;
  let origin: string;
  const running: Api[] = [];
  const clients: PrismaClient[] = [];

  beforeAll(async () => {
    site = await startSite(150);
    origin = originOf(site);
  });

  afterEach(async () => {
    for (const api of running.splice(0)) {
      killApi(api);
      await api.exited;
    }
    for (const client of clients.splice(0)) {
      await client.$disconnect();
    }
  });

  afterAll(async () => {
    site.closeAllConnections();
    await new Promise((done) => site.close(done));
  });

  it('lets only one of two simultaneous processes recover an interrupted scan', async () => {
    const storage = createStorage('simultaneous');
    const scanId = await seedInterruptedScan(storage.prisma);
    const [portA, portB] = [await freePort(), await freePort()];
    const first = startApi(storage.env, portA);
    const second = startApi(storage.env, portB);

    const loser = await Promise.race([
      first.exited.then(() => first),
      second.exited.then(() => second),
    ]);
    const winner = loser === first ? second : first;
    expect(await loser.exited).toBe(1);
    expect(loser.output()).toContain('already using this data folder');
    await waitForHealth(winner);

    expect((await waitForTerminal(storage.prisma, scanId)).status).toBe('completed');
    await expectNoDuplicates(storage.prisma, scanId);
    await expect(storage.prisma.scan.count()).resolves.toBe(1);
  });

  it('keeps a second process away from an active scan, on the same port or another', async () => {
    const storage = createStorage('second-process');
    const owner = startApi(storage.env, await freePort());
    await waitForHealth(owner);
    const scanId = await startScan(owner);
    await post(owner, `/scans/${scanId}/pause`);
    const before = await dumpScans(storage.prisma);

    for (const port of [owner.port, await freePort()]) {
      const second = startApi(storage.env, port);
      expect(await second.exited).toBe(1);
      expect(second.output()).toContain('already using this data folder');
    }
    expect(await dumpScans(storage.prisma)).toEqual(before);

    await post(owner, `/scans/${scanId}/resume`);
    expect((await waitForTerminal(storage.prisma, scanId)).status).toBe('completed');
  });

  it('leaves interrupted scans alone when the port is taken, and recovers them at the next start', async () => {
    const storage = createStorage('port-taken');
    const scanId = await seedInterruptedScan(storage.prisma);
    const before = await dumpScans(storage.prisma);
    const blocker = createServer();
    blocker.listen(0, 'localhost');
    await once(blocker, 'listening');
    const port = (blocker.address() as AddressInfo).port;

    const refused = startApi(storage.env, port);
    expect(await refused.exited).toBe(1);
    expect(refused.output()).toContain('EADDRINUSE');
    expect(await dumpScans(storage.prisma)).toEqual(before);

    await new Promise((done) => blocker.close(done));
    await waitForHealth(startApi(storage.env, port));
    expect((await waitForTerminal(storage.prisma, scanId)).status).toBe('completed');
  });

  it('exits on Ctrl+C when no scan is active, and starts again', async () => {
    const storage = createStorage('graceful-idle');
    const first = startApi(storage.env, await freePort());
    await waitForHealth(first);
    await expectCleanExit(first);

    await waitForHealth(startApi(storage.env, await freePort()));
    await expect(storage.prisma.scan.count()).resolves.toBe(0);
  });

  it.each(['running', 'paused', 'performance'] as const)(
    'exits on Ctrl+C and resumes the scan (%s)',
    async (phase) => {
      const status = phase === 'paused' ? 'paused' : 'running';
      const storage = createStorage(`graceful-${phase}`);
      const first = startApi(storage.env, await freePort());
      await waitForHealth(first);
      const scanId = await startScan(first);
      if (phase === 'paused') {
        await post(first, `/scans/${scanId}/pause`);
      }
      if (phase === 'performance') {
        await waitFor('a page to be measured', () =>
          storage.prisma.scan.findFirst({ where: { id: scanId, currentStage: 'performance' } }),
        );
        await new Promise((done) => setTimeout(done, 3000));
      }

      await expectCleanExit(first);

      const stored = await storage.prisma.scan.findUniqueOrThrow({ where: { id: scanId } });
      expect(stored.status).toBe(status);
      expect(stored.finishedAt).toBeNull();
      expect(stored.failureReason).toContain('API process stopped');
      const pages = completedPages(stored.configSnapshot);
      expect(pages.length).toBeGreaterThan(0);

      const second = startApi(storage.env, await freePort());
      await waitForHealth(second);
      const finished = await waitForTerminal(storage.prisma, scanId);
      expect(finished.status).toBe('completed');
      expect(finished.failureReason).toBeNull();
      expect(completedPages(finished.configSnapshot)).toEqual(expect.arrayContaining(pages));
      await expectNoDuplicates(storage.prisma, scanId);

      // The interruption must not show up as a problem of the scanned site.
      const uninterrupted = await post<ScanBody>(second, '/scans', {
        applicationId: finished.targetApplicationId,
        maxPages: 2,
      });
      expect((await waitForTerminal(storage.prisma, uninterrupted.id)).status).toBe('completed');
      expect(await findingKeys(storage.prisma, scanId)).toEqual(
        await findingKeys(storage.prisma, uninterrupted.id),
      );
    },
  );

  it('resumes an AI scan that was stopped during its Standard Scan', async () => {
    const storage = createStorage('graceful-ai');
    const env = { ...storage.env, AI_SCAN_SCRIPTED: '1' };
    const first = startApi(env, await freePort());
    await waitForHealth(first);
    const application = await post<{ id: string }>(first, '/applications', {
      name: 'Lifecycle',
      baseUrl: origin,
    });
    const scan = await post<ScanBody>(first, '/scans', {
      applicationId: application.id,
      mode: 'ai_advanced',
      maxPages: 2,
    });
    const linked = await waitFor('the linked Standard Scan', async () => {
      const row = await storage.prisma.scan.findFirst({ where: { id: { not: scan.id } } });
      return row !== null && completedPages(row.configSnapshot).length > 0 ? row : null;
    });

    await expectCleanExit(first);
    const stored = await storage.prisma.scan.findMany();
    expect(stored.map((row) => row.status)).toEqual(['running', 'running']);

    await waitForHealth(startApi(env, await freePort()));
    expect((await waitForTerminal(storage.prisma, scan.id)).status).toBe('completed');
    expect((await waitForTerminal(storage.prisma, linked.id)).status).toBe('completed');
    await expect(storage.prisma.scan.count()).resolves.toBe(2);
    await expectNoDuplicates(storage.prisma, linked.id);
  });

  function createStorage(name: string): { prisma: PrismaClient; env: NodeJS.ProcessEnv } {
    const directory = resolveRepoDataDir(`lifecycle-${name}`);
    mkdirSync(directory.absolute, { recursive: true });
    const env = {
      ...process.env,
      HOST: 'localhost',
      PREVUE_DATA_DIR: directory.absolute,
      DATABASE_URL: directory.databaseUrl,
    };
    execSync('pnpm exec prisma migrate deploy', { cwd: API_ROOT, env, stdio: 'pipe' });
    const prisma = new PrismaClient({
      adapter: new PrismaBetterSqlite3({ url: directory.databaseUrl }),
    });
    clients.push(prisma);
    return { prisma, env };
  }

  function startApi(env: NodeJS.ProcessEnv, port: number): Api {
    const [command, args] = WINDOWS
      ? [
          'powershell.exe',
          [...POWERSHELL, '-File', CONSOLE_SCRIPT, process.execPath, 'dist/main.js'],
        ]
      : [process.execPath, ['dist/main.js']];
    const child = spawn(command, args, {
      cwd: API_ROOT,
      env: { ...env, PORT: String(port) },
      stdio: 'pipe',
      windowsHide: true,
    });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (chunk: Buffer) => {
        output += chunk.toString();
      });
    }
    const exited = new Promise<number | null>((done) => child.on('close', done));
    const api: Api = { child, port, output: () => output, exited };
    running.push(api);
    return api;
  }

  async function seedInterruptedScan(prisma: PrismaClient): Promise<string> {
    const application = await prisma.targetApplication.create({
      data: { name: 'Lifecycle', baseUrl: origin },
    });
    const scan = await prisma.scan.create({
      data: {
        targetApplicationId: application.id,
        status: 'running',
        currentStage: 'discovery',
        progressPercent: 5,
        startedAt: new Date(),
        configSnapshot: JSON.stringify({ kind: 'scan', mode: 'standard', maxPages: 2 }),
      },
    });
    return scan.id;
  }

  async function startScan(api: Api): Promise<string> {
    const application = await post<{ id: string }>(api, '/applications', {
      name: 'Lifecycle',
      baseUrl: origin,
    });
    const scan = await post<ScanBody>(api, '/scans', {
      applicationId: application.id,
      maxPages: 2,
    });
    const prisma = clients.at(-1) as PrismaClient;
    await waitFor('a saved page', async () => {
      const row = await prisma.scan.findUniqueOrThrow({ where: { id: scan.id } });
      return completedPages(row.configSnapshot).length > 0 ? row : null;
    });
    return scan.id;
  }
});

describe('Database failures during a scan (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let site: Server;
  let applicationId: string;

  beforeAll(async () => {
    site = await startSite(0);
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    const application = await prisma.targetApplication.create({
      data: { name: 'Database failures', baseUrl: originOf(site) },
    });
    applicationId = application.id;
  });

  afterEach(async () => {
    await repairDatabase();
  });

  afterAll(async () => {
    await app.close();
    site.closeAllConnections();
    await new Promise((done) => site.close(done));
  });

  it('reports a failed creation and accepts the next scan', async () => {
    await breakDatabase('BEFORE INSERT ON "Scan"');
    const refused = await request(app.getHttpServer())
      .post('/scans')
      .send({ applicationId, maxPages: 1 })
      .expect(500);
    expect(JSON.stringify(refused.body)).not.toContain('simulated');
    await expect(prisma.scan.count()).resolves.toBe(0);

    await repairDatabase();
    const scanId = await createScan();
    expect((await waitForTerminal(prisma, scanId)).status).toBe('completed');
  });

  it('marks a scan failed when it cannot be started, and retries it', async () => {
    await breakDatabase(`BEFORE UPDATE ON "Scan" WHEN NEW."status" = 'running'`);
    const scanId = await createScan();
    const failed = await waitForTerminal(prisma, scanId);
    expect(failed.status).toBe('failed');
    expect(failed.failureReason).toContain('database error');
    await request(app.getHttpServer()).get('/health').expect(200);

    await repairDatabase();
    await request(app.getHttpServer()).post(`/scans/${scanId}/retry`).expect(201);
    expect((await waitForTerminal(prisma, scanId)).status).toBe('completed');
  });

  it('never reports completion that was not saved, and keeps results for the retry', async () => {
    await breakDatabase(`BEFORE UPDATE ON "Scan" WHEN NEW."status" = 'completed'`);
    const scanId = await createScan();
    const failed = await waitForTerminal(prisma, scanId);
    expect(failed.status).toBe('failed');
    expect(failed.progressPercent).toBeLessThan(100);
    expect(failed.failureReason).not.toContain('simulated');
    const findings = await prisma.finding.findMany({ where: { scanId }, orderBy: { id: 'asc' } });
    const stages = (JSON.parse(failed.configSnapshot) as { completedStages: string[] })
      .completedStages;
    expect(stages).toContain('regression');

    await repairDatabase();
    await request(app.getHttpServer()).post(`/scans/${scanId}/retry`).expect(201);
    expect((await waitForTerminal(prisma, scanId)).status).toBe('completed');
    await expect(
      prisma.finding.findMany({ where: { scanId }, orderBy: { id: 'asc' } }),
    ).resolves.toEqual(findings);
  });

  it('saves the failure later when no outcome can be stored at first', async () => {
    await breakDatabase(`BEFORE UPDATE ON "Scan" WHEN NEW."status" IN ('completed', 'failed')`);
    const scanId = await createScan();
    await waitFor('the scan to stop', async () =>
      (app.get(ScansService) as unknown as { unsaved: Map<string, unknown> }).unsaved.has(scanId)
        ? true
        : null,
    );
    expect((await prisma.scan.findUniqueOrThrow({ where: { id: scanId } })).status).toBe('running');
    await request(app.getHttpServer()).get('/scans').expect(200);

    await repairDatabase();
    const failed = await waitForTerminal(prisma, scanId);
    expect(failed.status).toBe('failed');
    const nextId = await createScan();
    expect((await waitForTerminal(prisma, nextId)).status).toBe('completed');
  });

  // Runs last: a worker that ignores shutdown keeps this data folder locked until the process exits.
  it('stops waiting for a stuck worker, keeps its checkpoint and does not hand over the data folder', async () => {
    vi.stubEnv('SCAN_SHUTDOWN_TIMEOUT_MS', '500');
    vi.spyOn(app.get(DiscoveryService), 'execute').mockImplementation(
      () => new Promise(() => undefined),
    );
    const scanId = await createScan();
    const before = await waitFor('the scan to run', () =>
      prisma.scan.findFirst({
        where: { id: scanId, status: 'running', currentStage: 'discovery' },
      }),
    );

    const startedAt = Date.now();
    await app.close();
    expect(Date.now() - startedAt).toBeLessThan(5000);
    vi.unstubAllEnvs();

    const after = await prisma.scan.findUniqueOrThrow({ where: { id: scanId } });
    expect(after.status).toBe('running');
    expect(after.failureReason).toContain('API process stopped');
    expect(after.configSnapshot).toBe(before.configSnapshot);
    expect(() => new InstanceLock().acquire(undefined, 50)).toThrow(InstanceLockedError);
  });

  async function createScan(): Promise<string> {
    const created = await request(app.getHttpServer())
      .post('/scans')
      .send({ applicationId, maxPages: 1 })
      .expect(201);
    return (created.body as ScanBody).id;
  }

  // A trigger makes the real statement fail inside SQLite.
  async function breakDatabase(event: string): Promise<void> {
    await prisma.$executeRawUnsafe(
      `CREATE TRIGGER simulated_failure ${event} BEGIN SELECT RAISE(ABORT, 'simulated failure'); END`,
    );
  }

  async function repairDatabase(): Promise<void> {
    await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS simulated_failure');
  }
});

async function startSite(delayMs: number): Promise<Server> {
  const server = createServer((_request, response) => {
    setTimeout(() => {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(
        '<!doctype html><html lang="en"><head><title>Lifecycle</title></head><body><h1>Lifecycle</h1><a href="/about">About</a></body></html>',
      );
    }, delayMs);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server;
}

function originOf(server: Server): string {
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function freePort(): Promise<number> {
  const server = createServer();
  server.listen(0, 'localhost');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  return port;
}

async function expectCleanExit(api: Api): Promise<void> {
  const stoppedAt = Date.now();
  if (WINDOWS) {
    api.child.stdin?.write('\n');
  } else {
    api.child.kill('SIGINT');
  }
  const code = await api.exited;
  // Lighthouse can need about 10 seconds to notice that its browser is gone.
  expect(Date.now() - stoppedAt).toBeLessThan(16_000);
  expect(api.output()).not.toContain('did not stop in time');
  // Playwright exits with 130 when its own Ctrl+C handler ends the process before Prevue has finished.
  expect(code).not.toBe(130);
  if (WINDOWS) {
    const query = `@(Get-CimInstance Win32_Process -Filter 'ParentProcessId=${parseInt(api.output(), 10)}').Count`;
    const leftovers = execFileSync('powershell.exe', [...POWERSHELL, '-Command', query], {
      encoding: 'utf8',
    });
    expect(leftovers.trim()).toBe('0');
  }
}

function killApi(api: Api): void {
  if (!WINDOWS) {
    api.child.kill('SIGKILL');
  } else if (api.child.exitCode === null) {
    execSync(`taskkill /PID ${api.child.pid} /T /F`, { stdio: 'ignore' });
  }
}

async function waitForHealth(api: Api): Promise<void> {
  await waitFor(`the API on port ${api.port}`, async () => {
    if (api.child.exitCode !== null) {
      throw new Error(`The API exited early: ${api.output()}`);
    }
    const response = await fetch(`http://localhost:${api.port}/health`).catch(() => null);
    return response?.ok ? true : null;
  });
}

async function post<T>(api: Api, path: string, body: unknown = {}): Promise<T> {
  const response = await fetch(`http://localhost:${api.port}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`POST ${path} failed with ${response.status}: ${await response.text()}`);
  }
  return (await response.json()) as T;
}

function waitForTerminal(prisma: PrismaClient, scanId: string) {
  return waitFor(`scan ${scanId} to finish`, () =>
    prisma.scan.findFirst({ where: { id: scanId, status: { notIn: [...ACTIVE] } } }),
  );
}

async function dumpScans(prisma: PrismaClient): Promise<unknown> {
  return {
    scans: await prisma.scan.findMany({ orderBy: { id: 'asc' } }),
    findings: await prisma.finding.findMany({ orderBy: { id: 'asc' } }),
    evidence: await prisma.evidence.findMany({ orderBy: { id: 'asc' } }),
  };
}

async function expectNoDuplicates(prisma: PrismaClient, scanId: string): Promise<void> {
  const routes = await prisma.discoveredRoute.findMany({ where: { scanId } });
  expect(new Set(routes.map((route) => route.url)).size).toBe(routes.length);
  const findings = await prisma.finding.findMany({ where: { scanId } });
  expect(new Set(findings.map((finding) => finding.fingerprint)).size).toBe(findings.length);
}

async function findingKeys(prisma: PrismaClient, scanId: string): Promise<string[]> {
  const findings = await prisma.finding.findMany({ where: { scanId } });
  return findings
    .map((finding) => `${finding.module}: ${finding.title} (${finding.fingerprint})`)
    .sort();
}

function completedPages(configSnapshot: string): string[] {
  const parsed = JSON.parse(configSnapshot) as { completedPages?: Record<string, string[]> };
  return Object.entries(parsed.completedPages ?? {}).flatMap(([stage, pages]) =>
    pages.map((page) => `${stage}:${page}`),
  );
}

async function waitFor<T>(what: string, check: () => Promise<T | null>): Promise<T> {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    const result = await check();
    if (result !== null) {
      return result;
    }
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error(`Timed out waiting for ${what}.`);
}
