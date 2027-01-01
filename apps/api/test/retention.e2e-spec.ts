import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { getEvidenceDir, getEvidenceQuarantineDir } from '../src/database/storage-paths.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { ScanRetentionService } from '../src/scans/scan-retention.service.js';

type ScanBody = {
  id: string;
  status: string;
  createdAt?: string;
  restoredAt?: string | null;
};

type RecycledScanBody = ScanBody & {
  deletedAt: string;
  purgeAfter: string;
};

describe('Scan retention (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let retention: ScanRetentionService;
  const createdApplicationIds: string[] = [];
  const historicalScanIds: string[] = [];
  const originalRetentionLimit = process.env.SCAN_RETENTION_LIMIT;
  const originalRecycleDays = process.env.SCAN_RECYCLE_BIN_DAYS;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    retention = app.get(ScanRetentionService);

    // The isolated database starts empty, so these scans stand in for existing history.
    const application = await prisma.targetApplication.create({
      data: { name: 'Retention history', baseUrl: 'https://example.com/retention-history' },
    });
    for (const createdAt of ['2026-06-01T00:00:00.000Z', '2026-06-02T00:00:00.000Z']) {
      await createStoredScan(application.id, 'completed', createdAt);
    }

    const historical = await prisma.scan.findMany({
      where: { deletedAt: null },
      select: { id: true },
    });
    historicalScanIds.push(...historical.map((scan) => scan.id));
  });

  afterEach(async () => {
    restoreRetentionEnv();
    const ids = createdApplicationIds.splice(0, createdApplicationIds.length);
    if (ids.length === 0) {
      return;
    }

    const scans = await prisma.scan.findMany({
      where: { targetApplicationId: { in: ids } },
      select: { id: true },
    });
    await prisma.scan.updateMany({
      where: { parentScanId: { in: scans.map((scan) => scan.id) } },
      data: { parentScanId: null },
    });
    await prisma.scan.deleteMany({
      where: { targetApplicationId: { in: ids } },
    });
    await prisma.targetApplication.deleteMany({
      where: { id: { in: ids } },
    });
    for (const scan of scans) {
      rmSync(resolve(getEvidenceDir(), scan.id), { recursive: true, force: true });
    }
  });

  afterAll(async () => {
    restoreRetentionEnv();
    await app.close();
  });

  it('keeps the latest visible scans and never recycles active scans', async () => {
    const applicationId = await createApplication();
    const visibleBefore = await prisma.scan.count({ where: { deletedAt: null } });
    const active = await createStoredScan(applicationId, 'running', '2019-01-01T00:00:00.000Z');
    const overflow = await createStoredScan(applicationId, 'completed', '2020-01-01T00:00:00.000Z');
    process.env.SCAN_RETENTION_LIMIT = String(visibleBefore + 1);

    await retention.runCleanup();

    const activeScan = await prisma.scan.findUnique({ where: { id: active.id } });
    const overflowScan = await prisma.scan.findUnique({ where: { id: overflow.id } });
    expect(activeScan?.deletedAt).toBeNull();
    expect(activeScan?.status).toBe('running');
    expect(overflowScan?.deletedAt).not.toBeNull();
    expect(overflowScan?.purgeAfter).not.toBeNull();

    const listed = await request(app.getHttpServer()).get('/scans').expect(200);
    expect((listed.body as ScanBody[]).some((scan) => scan.id === overflow.id)).toBe(false);
    expect((listed.body as ScanBody[]).some((scan) => scan.id === active.id)).toBe(true);
    await request(app.getHttpServer()).get(`/scans/${overflow.id}`).expect(404);

    await expectHistoricalScansPreserved();
  });

  it('preserves findings, reports, and evidence in the recycle bin and restores them', async () => {
    const applicationId = await createApplication();
    const visibleBefore = await prisma.scan.count({ where: { deletedAt: null } });
    const scan = await createStoredScan(applicationId, 'completed', '2020-01-01T00:00:00.000Z');
    const finding = await prisma.finding.create({
      data: {
        scanId: scan.id,
        fingerprint: 'retention.restore:home',
        classification: 'confirmed_defect',
        module: 'browser',
        severity: 'medium',
        title: 'Restore should keep this finding.',
      },
    });
    await prisma.report.create({
      data: {
        scanId: scan.id,
        verdict: 'not_ready',
        payload: JSON.stringify({ scanId: scan.id, handoffVersion: 2 }),
      },
    });
    const evidencePath = writeScanEvidence(scan.id, 'restore.txt', 'keep-me');
    await prisma.evidence.create({
      data: {
        scanId: scan.id,
        findingId: finding.id,
        type: 'snapshot',
        relativePath: `${scan.id}/restore.txt`,
        sha256: 'abc',
        byteSize: 7,
        contentType: 'text/plain',
      },
    });

    process.env.SCAN_RETENTION_LIMIT = String(visibleBefore);
    await retention.runCleanup();

    const recycled = await request(app.getHttpServer()).get('/scans/recycle-bin').expect(200);
    expect((recycled.body as RecycledScanBody[]).some((item) => item.id === scan.id)).toBe(true);
    await expect(prisma.finding.count({ where: { scanId: scan.id } })).resolves.toBe(1);
    await expect(prisma.report.count({ where: { scanId: scan.id } })).resolves.toBe(1);
    expect(existsSync(evidencePath)).toBe(true);
    const listedFindings = await request(app.getHttpServer()).get('/findings').expect(200);
    expect(
      (listedFindings.body as Array<{ id: string }>).some((item) => item.id === finding.id),
    ).toBe(false);

    restoreRetentionEnv();
    const restored = await request(app.getHttpServer()).post(`/scans/${scan.id}/restore`).expect(201);
    expect((restored.body as ScanBody).id).toBe(scan.id);
    expect((restored.body as ScanBody).status).toBe('completed');
    expect((restored.body as ScanBody).restoredAt).toBeTruthy();
    const restoredRow = await prisma.scan.findUnique({ where: { id: scan.id } });
    expect(restoredRow?.createdAt.toISOString()).toBe('2020-01-01T00:00:00.000Z');
    expect(restoredRow?.restoredAt).not.toBeNull();
    await request(app.getHttpServer()).get(`/scans/${scan.id}`).expect(200);
    const listedAfterRestore = await request(app.getHttpServer()).get('/scans').expect(200);
    expect((listedAfterRestore.body as ScanBody[])[0]?.id).toBe(scan.id);
    expect((listedAfterRestore.body as ScanBody[]).filter((item) => item.id === scan.id)).toHaveLength(1);
    await request(app.getHttpServer()).get(`/scans/${scan.id}/report`).expect(200);
    const restoredFindings = await request(app.getHttpServer())
      .get('/findings')
      .query({ scanId: scan.id })
      .expect(200);
    expect((restoredFindings.body as Array<{ id: string }>).some((item) => item.id === finding.id)).toBe(
      true,
    );
    expect(existsSync(evidencePath)).toBe(true);

    await expectHistoricalScansPreserved();
  });

  it('places a restored scan first and recycles the oldest eligible scan when history is full', async () => {
    const applicationId = await createApplication();
    const visibleBefore = await prisma.scan.count({ where: { deletedAt: null } });
    const oldest = await createStoredScan(applicationId, 'completed', '2020-01-01T00:00:00.000Z');
    const recycled = await createStoredScan(applicationId, 'failed', '2019-01-01T00:00:00.000Z');
    const active = await createStoredScan(applicationId, 'running', '2018-01-01T00:00:00.000Z');
    process.env.SCAN_RETENTION_LIMIT = String(visibleBefore + 2);

    await retention.runCleanup();
    await expect(prisma.scan.findUnique({ where: { id: recycled.id } })).resolves.toMatchObject({
      deletedAt: expect.any(Date),
    });

    const restored = await request(app.getHttpServer()).post(`/scans/${recycled.id}/restore`).expect(201);
    expect((restored.body as ScanBody).id).toBe(recycled.id);
    expect((restored.body as ScanBody).status).toBe('failed');

    const listed = await request(app.getHttpServer()).get('/scans').expect(200);
    const visible = listed.body as ScanBody[];
    expect(visible[0]?.id).toBe(recycled.id);
    expect(visible.filter((item) => item.id === recycled.id)).toHaveLength(1);
    expect(visible.some((item) => item.id === oldest.id)).toBe(false);
    expect(visible.some((item) => item.id === active.id)).toBe(true);

    const recycledOldest = await prisma.scan.findUnique({ where: { id: oldest.id } });
    expect(recycledOldest?.deletedAt).not.toBeNull();
    const restoredRow = await prisma.scan.findUnique({ where: { id: recycled.id } });
    expect(restoredRow?.deletedAt).toBeNull();
    expect(restoredRow?.createdAt.toISOString()).toBe('2019-01-01T00:00:00.000Z');
    expect(restoredRow?.status).toBe('failed');
    await expect(prisma.scan.count({ where: { deletedAt: null } })).resolves.toBe(visibleBefore + 2);

    await prisma.scan.update({
      where: { id: active.id },
      data: { status: 'cancelled', finishedAt: new Date(), currentStage: 'cancelled' },
    });
    await expectHistoricalScansPreserved();
  });

  it('permanently deletes expired recycle-bin scans and only their evidence', async () => {
    const applicationId = await createApplication();
    const visibleBefore = await prisma.scan.count({ where: { deletedAt: null } });
    const expired = await createStoredScan(applicationId, 'failed', '2020-01-01T00:00:00.000Z');
    const keeper = await createStoredScan(applicationId, 'completed', '2021-01-01T00:00:00.000Z');
    const expiredEvidence = writeScanEvidence(expired.id, 'expired.txt', 'gone');
    const keeperEvidence = writeScanEvidence(keeper.id, 'keeper.txt', 'stay');
    await prisma.evidence.create({
      data: {
        scanId: expired.id,
        type: 'snapshot',
        relativePath: `${expired.id}/expired.txt`,
        sha256: 'expired',
        byteSize: 4,
        contentType: 'text/plain',
      },
    });
    await prisma.evidence.create({
      data: {
        scanId: keeper.id,
        type: 'snapshot',
        relativePath: `${keeper.id}/keeper.txt`,
        sha256: 'keeper',
        byteSize: 4,
        contentType: 'text/plain',
      },
    });
    await prisma.finding.create({
      data: {
        scanId: expired.id,
        fingerprint: 'retention.purge:home',
        classification: 'confirmed_defect',
        module: 'browser',
        severity: 'low',
        title: 'Expired finding',
      },
    });
    await prisma.report.create({
      data: {
        scanId: expired.id,
        verdict: 'not_ready',
        payload: '{}',
      },
    });

    process.env.SCAN_RETENTION_LIMIT = String(visibleBefore + 1);
    await retention.runCleanup();
    await prisma.scan.update({
      where: { id: expired.id },
      data: { purgeAfter: new Date('2020-01-02T00:00:00.000Z') },
    });

    await retention.runCleanup();

    await expect(prisma.scan.findUnique({ where: { id: expired.id } })).resolves.toBeNull();
    await expect(prisma.finding.count({ where: { scanId: expired.id } })).resolves.toBe(0);
    await expect(prisma.report.count({ where: { scanId: expired.id } })).resolves.toBe(0);
    await expect(prisma.evidence.count({ where: { scanId: expired.id } })).resolves.toBe(0);
    expect(existsSync(expiredEvidence)).toBe(false);
    expect(existsSync(keeperEvidence)).toBe(true);
    await expect(prisma.scan.findUnique({ where: { id: keeper.id } })).resolves.not.toBeNull();

    await expectHistoricalScansPreserved();
  });

  it('retries cleanup when evidence files are already missing', async () => {
    const applicationId = await createApplication();
    const visibleBefore = await prisma.scan.count({ where: { deletedAt: null } });
    const scan = await createStoredScan(applicationId, 'cancelled', '2020-01-01T00:00:00.000Z');
    const evidencePath = writeScanEvidence(scan.id, 'missing.txt', 'temp');
    await prisma.evidence.create({
      data: {
        scanId: scan.id,
        type: 'snapshot',
        relativePath: `${scan.id}/missing.txt`,
        sha256: 'missing',
        byteSize: 4,
        contentType: 'text/plain',
      },
    });

    process.env.SCAN_RETENTION_LIMIT = String(visibleBefore);
    await retention.runCleanup();
    rmSync(evidencePath, { force: true });
    await prisma.scan.update({
      where: { id: scan.id },
      data: { purgeAfter: new Date('2020-01-02T00:00:00.000Z') },
    });

    await expect(retention.runCleanup()).resolves.toBeUndefined();
    await expect(prisma.scan.findUnique({ where: { id: scan.id } })).resolves.toBeNull();

    const orphanId = `orphan-${randomUUID()}`;
    const orphanDir = resolve(getEvidenceDir(), orphanId);
    mkdirSync(orphanDir, { recursive: true });
    writeFileSync(resolve(orphanDir, 'leftover.txt'), 'retry');
    await retention.runCleanup();
    expect(existsSync(orphanDir)).toBe(false);

    const findQuarantined = () =>
      readdirSync(getEvidenceQuarantineDir()).filter((batch) =>
        existsSync(resolve(getEvidenceQuarantineDir(), batch, orphanId)),
      );
    const [batch] = findQuarantined();
    const quarantinedFile = resolve(getEvidenceQuarantineDir(), batch ?? '', orphanId, 'leftover.txt');
    expect(readFileSync(quarantinedFile, 'utf8')).toBe('retry');

    await retention.runCleanup(new Date(Date.now() + 365 * 24 * 60 * 60 * 1000));
    expect(findQuarantined()).toEqual([batch]);
    expect(readFileSync(quarantinedFile, 'utf8')).toBe('retry');

    await expectHistoricalScansPreserved();
  });

  it('serializes concurrent cleanup runs without recycling historical scans', async () => {
    const applicationId = await createApplication();
    const visibleBefore = await prisma.scan.count({ where: { deletedAt: null } });
    const overflow = await createStoredScan(applicationId, 'completed', '2020-01-01T00:00:00.000Z');
    process.env.SCAN_RETENTION_LIMIT = String(visibleBefore);

    await Promise.all([retention.runCleanup(), retention.runCleanup(), retention.runCleanup()]);

    const recycled = await prisma.scan.findUnique({ where: { id: overflow.id } });
    expect(recycled?.deletedAt).not.toBeNull();
    await expect(prisma.scan.count({ where: { id: overflow.id, deletedAt: { not: null } } })).resolves.toBe(
      1,
    );
    await expectHistoricalScansPreserved();
  });

  async function createApplication(): Promise<string> {
    const created = await request(app.getHttpServer())
      .post('/applications')
      .send({
        name: `Retention ${randomUUID()}`,
        baseUrl: `https://example.com/retention-${randomUUID()}`,
      })
      .expect(201);
    const id = (created.body as { id: string }).id;
    createdApplicationIds.push(id);
    return id;
  }

  async function createStoredScan(
    applicationId: string,
    status: 'completed' | 'failed' | 'cancelled' | 'running' | 'queued' | 'paused',
    createdAt: string,
  ) {
    return prisma.scan.create({
      data: {
        targetApplicationId: applicationId,
        status,
        currentStage: status,
        progressPercent: status === 'completed' ? 100 : 40,
        configSnapshot: JSON.stringify({ kind: 'scan' }),
        startedAt: new Date(createdAt),
        finishedAt: status === 'running' || status === 'queued' || status === 'paused' ? null : new Date(createdAt),
        createdAt: new Date(createdAt),
      },
    });
  }

  function writeScanEvidence(scanId: string, fileName: string, contents: string): string {
    const directory = resolve(getEvidenceDir(), scanId);
    mkdirSync(directory, { recursive: true });
    const absolutePath = resolve(directory, fileName);
    writeFileSync(absolutePath, contents);
    return absolutePath;
  }

  async function expectHistoricalScansPreserved(): Promise<void> {
    for (const scanId of historicalScanIds) {
      const scan = await prisma.scan.findUnique({ where: { id: scanId } });
      expect(scan).not.toBeNull();
      expect(scan?.deletedAt).toBeNull();
    }
  }

  function restoreRetentionEnv(): void {
    if (originalRetentionLimit === undefined) {
      delete process.env.SCAN_RETENTION_LIMIT;
    } else {
      process.env.SCAN_RETENTION_LIMIT = originalRetentionLimit;
    }
    if (originalRecycleDays === undefined) {
      delete process.env.SCAN_RECYCLE_BIN_DAYS;
    } else {
      process.env.SCAN_RECYCLE_BIN_DAYS = originalRecycleDays;
    }
  }
});
