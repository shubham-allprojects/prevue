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
      res.end(
        '<!doctype html><html><head><title>Recycle</title></head><body><h1>Recycle fixture</h1></body></html>',
      );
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

    const listed = await request(app.getHttpServer())
      .get('/scans/recycle-bin?page=1&limit=10')
      .expect(200);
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
      ((visible.body as { items: Array<{ id: string }> }).items ?? []).some(
        (scan) => scan.id === scanId,
      ),
    ).toBe(true);

    await prisma.scan.update({
      where: { id: scanId },
      data: {
        deletedAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000),
        purgeAfter: new Date(Date.now() - 1000),
      },
    });
    const expiredList = await request(app.getHttpServer())
      .get('/scans/recycle-bin?page=1&limit=10')
      .expect(200);
    expect(
      ((expiredList.body as { items: RecycledBody[] }).items[0] ?? { restorable: true }).restorable,
    ).toBe(false);
    await request(app.getHttpServer()).post(`/scans/${scanId}/restore`).expect(409);
  });

  it('counts and pages every recycled scan without duplicates, gaps or a maximum', async () => {
    const { ScanRetentionService } = await import('../src/scans/scan-retention.service.js');
    const retention = app.get(ScanRetentionService);
    const http = () => request(app.getHttpServer());
    const count = async () =>
      ((await http().get('/scans/recycle-bin/count').expect(200)).body as { total: number }).total;
    const readPage = async (page: number) =>
      (await http().get(`/scans/recycle-bin?page=${page}&limit=10`).expect(200)).body as {
        items: RecycledBody[];
        total: number;
      };

    // Removes the expired scan left by the previous test.
    await retention.runCleanup();
    expect(await count()).toBe(0);

    const application = await prisma.targetApplication.findFirstOrThrow();
    const day = 24 * 60 * 60 * 1000;
    const now = Date.now();
    // 125 scans in groups of 25 that were removed at the same moment.
    await prisma.scan.createMany({
      data: Array.from({ length: 125 }, (_, index) => ({
        id: `bin-${String((index * 37) % 125).padStart(3, '0')}`,
        targetApplicationId: application.id,
        status: 'completed',
        progressPercent: 100,
        configSnapshot: '{}',
        createdAt: new Date(now - 30 * day),
        deletedAt: new Date(now - Math.floor(index / 25) * 60_000),
        purgeAfter: new Date(now + 7 * day),
      })),
    });

    const seen: RecycledBody[] = [];
    for (let page = 1; page <= 13; page += 1) {
      const result = await readPage(page);
      expect(result.total).toBe(125);
      expect(result.items).toHaveLength(page === 13 ? 5 : 10);
      seen.push(...result.items);
    }
    expect(new Set(seen.map((item) => item.id)).size).toBe(125);
    const removedAt = seen.map((item) => Date.parse(item.deletedAt));
    expect(removedAt).toEqual([...removedAt].sort((a, b) => b - a));
    expect(await count()).toBe(125);

    // Restoring the last page empties it, and the total still says which page is the last one.
    for (const item of seen.slice(120)) {
      await http().post(`/scans/${item.id}/restore`).expect(201);
    }
    expect(await count()).toBe(120);
    expect(await readPage(13)).toMatchObject({ items: [], total: 120 });
    expect((await readPage(12)).items).toHaveLength(10);

    // Retention cleanup permanently deletes expired scans.
    await prisma.scan.updateMany({
      where: { id: { in: seen.slice(0, 4).map((item) => item.id) } },
      data: { purgeAfter: new Date(now - 1000) },
    });
    await retention.runCleanup();
    expect(await count()).toBe(116);
    expect((await readPage(1)).total).toBe(116);

    // Scans over the history limit move into the bin.
    const visible = await prisma.scan.count({ where: { deletedAt: null } });
    const originalLimit = process.env.SCAN_RETENTION_LIMIT;
    process.env.SCAN_RETENTION_LIMIT = String(visible - 1);
    try {
      await retention.runCleanup();
    } finally {
      restoreEnv({ SCAN_RETENTION_LIMIT: originalLimit });
    }
    expect(await count()).toBe(117);
  });

  it('updates the database count and page count immediately after restore and cleanup', async () => {
    const { ScanRetentionService } = await import('../src/scans/scan-retention.service.js');
    const retention = app.get(ScanRetentionService);
    const http = () => request(app.getHttpServer());
    const count = async () =>
      ((await http().get('/scans/recycle-bin/count').expect(200)).body as { total: number }).total;
    const readPage = async (page: number, limit: number) =>
      (await http().get(`/scans/recycle-bin?page=${page}&limit=${limit}`).expect(200)).body as {
        items: RecycledBody[];
        total: number;
        limit: number;
      };
    const pageCount = (total: number, limit: number) => Math.max(1, Math.ceil(total / limit));

    await retention.runCleanup();
    await prisma.scan.updateMany({
      where: { deletedAt: { not: null } },
      data: { purgeAfter: new Date(Date.now() - 1000) },
    });
    await retention.runCleanup();
    expect(await count()).toBe(0);

    const application = await prisma.targetApplication.findFirstOrThrow();
    const day = 24 * 60 * 60 * 1000;
    const now = Date.now();
    await prisma.scan.createMany({
      data: Array.from({ length: 25 }, (_, index) => ({
        id: `live-bin-${String(index + 1).padStart(2, '0')}`,
        targetApplicationId: application.id,
        status: 'completed',
        progressPercent: 100,
        configSnapshot: '{}',
        createdAt: new Date(now - 30 * day),
        deletedAt: new Date(now - (index + 1) * 60_000),
        purgeAfter: new Date(now + 7 * day),
      })),
    });

    expect(await count()).toBe(25);
    expect(pageCount(await count(), 5)).toBe(5);
    expect((await readPage(1, 10)).total).toBe(25);
    expect(pageCount((await readPage(1, 10)).total, 10)).toBe(3);

    const originalLimit = process.env.SCAN_RETENTION_LIMIT;
    process.env.SCAN_RETENTION_LIMIT = '1000';
    try {
      await http().post('/scans/live-bin-01/restore').expect(201);
      expect(await count()).toBe(24);
      expect(pageCount(await count(), 5)).toBe(5);
      expect((await readPage(1, 10)).total).toBe(24);

      for (let index = 2; index <= 6; index += 1) {
        await http()
          .post(`/scans/live-bin-${String(index).padStart(2, '0')}/restore`)
          .expect(201);
      }
      expect(await count()).toBe(19);
      expect(pageCount(await count(), 5)).toBe(4);
      expect(pageCount((await readPage(1, 10)).total, 10)).toBe(2);
      expect(await readPage(5, 5)).toMatchObject({ items: [], total: 19 });
      expect((await readPage(4, 5)).items.length).toBeGreaterThan(0);
    } finally {
      restoreEnv({ SCAN_RETENTION_LIMIT: originalLimit });
    }

    await prisma.scan.updateMany({
      where: {
        id: { in: ['live-bin-07', 'live-bin-08', 'live-bin-09', 'live-bin-10', 'live-bin-11'] },
      },
      data: { purgeAfter: new Date(now - 1000) },
    });
    await retention.runCleanup();
    expect(await count()).toBe(14);
    expect(pageCount(await count(), 5)).toBe(3);
    expect((await readPage(1, 10)).total).toBe(14);
    expect(pageCount((await readPage(1, 10)).total, 10)).toBe(2);
  });

  it('changes the version when the bin contents change but the total does not', async () => {
    const { ScanRetentionService } = await import('../src/scans/scan-retention.service.js');
    const retention = app.get(ScanRetentionService);
    const http = () => request(app.getHttpServer());
    type Count = { total: number; version: string };
    const count = async () =>
      (await http().get('/scans/recycle-bin/count').expect(200)).body as Count;
    const readPage = async (page: number) =>
      (await http().get(`/scans/recycle-bin?page=${page}&limit=10`).expect(200)).body as Count & {
        items: RecycledBody[];
      };

    const application = await prisma.targetApplication.findFirstOrThrow();
    const now = Date.now();
    const removedTogether = new Date(now);
    const purgeAfter = new Date(now + 7 * 24 * 60 * 60 * 1000);
    const scan = (id: string, deletedAt: Date | null) => ({
      id,
      targetApplicationId: application.id,
      status: 'completed' as const,
      progressPercent: 100,
      configSnapshot: '{}',
      createdAt: new Date(now),
      deletedAt,
      purgeAfter: deletedAt === null ? null : purgeAfter,
    });
    await prisma.scan.createMany({
      data: [
        ...Array.from({ length: 12 }, (_, index) => scan(`swap-${index}`, removedTogether)),
        scan('swap-incoming', null),
      ],
    });

    const before = await count();
    expect(before.version).toMatch(/^[0-9a-f]{16}$/);
    expect(await count()).toEqual(before);
    // Every page reports the same version as the count, so a loaded list is not reloaded again.
    for (const page of [1, 2, 99]) {
      expect(await readPage(page)).toMatchObject(before);
    }

    // One scan enters and another is purged between two checks, with the same removal time.
    await prisma.scan.update({
      where: { id: 'swap-incoming' },
      data: { deletedAt: removedTogether, purgeAfter },
    });
    await prisma.scan.update({
      where: { id: 'swap-0' },
      data: { purgeAfter: new Date(now - 1000) },
    });
    const originalLimit = process.env.SCAN_RETENTION_LIMIT;
    process.env.SCAN_RETENTION_LIMIT = '1000';
    try {
      await retention.runCleanup();
      const swapped = await count();
      expect(swapped.total).toBe(before.total);
      expect(swapped.version).not.toBe(before.version);
      const page = await readPage(1);
      expect(page).toMatchObject(swapped);
      expect(page.items.map((item) => item.id)).toContain('swap-incoming');

      await http().post('/scans/swap-1/restore').expect(201);
      const restored = await count();
      expect(restored.total).toBe(before.total - 1);
      expect(restored.version).not.toBe(swapped.version);

      // The same scan can return to the bin with a new removal time.
      await prisma.scan.update({
        where: { id: 'swap-1' },
        data: { deletedAt: new Date(now + 1000), purgeAfter },
      });
      const returned = await count();
      expect(returned.total).toBe(swapped.total);
      expect(returned.version).not.toBe(swapped.version);
    } finally {
      restoreEnv({ SCAN_RETENTION_LIMIT: originalLimit });
    }
  });

  async function waitForScan(id: string): Promise<void> {
    const deadline = Date.now() + 120000;
    while (Date.now() < deadline) {
      const response = await request(app.getHttpServer())
        .get(`/scans/${id}?view=status`)
        .expect(200);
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
