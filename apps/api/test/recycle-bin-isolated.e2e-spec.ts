import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { execSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { resolveRepoDataDir } from './recovery-test-env.js';

type RecycledBody = {
  id: string;
  applicationUrl: string | null;
  deletedAt: string;
  purgeAfter: string;
  restorable: boolean;
};

describe('Isolated Recycle Bin restore (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: import('../src/prisma/prisma.service.js').PrismaService;
  let server: Server;
  let origin: string;
  const dataDir = resolveRepoDataDir('recycle-isolated');
  const originalEnv = {
    PREVUE_DATA_DIR: process.env.PREVUE_DATA_DIR,
    DATABASE_URL: process.env.DATABASE_URL,
  };

  beforeAll(async () => {
    process.env.PREVUE_DATA_DIR = dataDir.relative;
    process.env.DATABASE_URL = dataDir.databaseUrl;
    rmSync(dataDir.absolute, { recursive: true, force: true });
    mkdirSync(dataDir.absolute, { recursive: true });
    execSync('pnpm exec prisma migrate deploy', {
      cwd: resolve(import.meta.dirname, '..'),
      env: process.env,
      stdio: 'pipe',
    });

    server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><head><title>Recycle</title></head><body><h1>Recycle fixture</h1></body></html>');
    });
    await new Promise<void>((resolveListen) => {
      server.listen(0, '127.0.0.1', () => resolveListen());
    });
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const { AppModule } = await import('../src/app.module.js');
    const { PrismaService } = await import('../src/prisma/prisma.service.js');
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect().catch(() => undefined);
    await new Promise<void>((resolveClose, reject) => {
      server.close((error) => (error ? reject(error) : resolveClose()));
    });
    rmSync(dataDir.absolute, { recursive: true, force: true });
    restoreEnv(originalEnv);
  });

  it('lists recycled scans, restores eligible scans, and rejects expired restores', async () => {
    const createdApp = await request(app.getHttpServer())
      .post('/applications')
      .send({ name: `recycle-${Date.now()}`, baseUrl: origin })
      .expect(201);
    const createdScan = await request(app.getHttpServer())
      .post('/scans')
      .send({
        applicationId: (createdApp.body as { id: string }).id,
        mode: 'standard',
        maxPages: 1,
        executionTimeoutMs: 120000,
      })
      .expect(201);
    const scanId = (createdScan.body as { id: string }).id;
    await waitForScan(scanId);
    const findingsBefore = await prisma.finding.count({ where: { scanId } });

    const deletedAt = new Date();
    const purgeAfter = new Date(deletedAt.getTime() + 7 * 24 * 60 * 60 * 1000);
    await prisma.scan.update({
      where: { id: scanId },
      data: { deletedAt, purgeAfter },
    });

    const listed = await request(app.getHttpServer()).get('/scans/recycle-bin?page=1&limit=10').expect(200);
    const items = (listed.body as { items: RecycledBody[]; total: number }).items;
    expect((listed.body as { total: number }).total).toBe(1);
    expect(items[0]?.id).toBe(scanId);
    expect(items[0]?.applicationUrl).toContain('127.0.0.1');
    expect(items[0]?.restorable).toBe(true);

    await request(app.getHttpServer()).post(`/scans/${scanId}/restore`).expect(201);
    const restored = await prisma.scan.findUnique({ where: { id: scanId } });
    expect(restored?.deletedAt).toBeNull();
    await expect(prisma.finding.count({ where: { scanId } })).resolves.toBe(findingsBefore);

    const visible = await request(app.getHttpServer()).get('/scans?page=1&limit=10').expect(200);
    expect(
      ((visible.body as { items: Array<{ id: string }> }).items ?? []).some((scan) => scan.id === scanId),
    ).toBe(true);

    await prisma.scan.update({
      where: { id: scanId },
      data: { deletedAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000), purgeAfter: new Date(Date.now() - 1000) },
    });
    const expiredList = await request(app.getHttpServer()).get('/scans/recycle-bin?page=1&limit=10').expect(200);
    expect(((expiredList.body as { items: RecycledBody[] }).items[0] ?? { restorable: true }).restorable).toBe(
      false,
    );
    await request(app.getHttpServer()).post(`/scans/${scanId}/restore`).expect(409);
  });

  async function waitForScan(id: string): Promise<void> {
    const deadline = Date.now() + 120000;
    while (Date.now() < deadline) {
      const response = await request(app.getHttpServer()).get(`/scans/${id}?view=status`).expect(200);
      const status = (response.body as { status: string }).status;
      if (status === 'completed' || status === 'failed' || status === 'cancelled') {
        expect(status).toBe('completed');
        return;
      }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 200));
    }
    throw new Error(`Scan ${id} did not finish.`);
  }
});

function restoreEnv(original: Record<string, string | undefined>): void {
  for (const [key, value] of Object.entries(original)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}
