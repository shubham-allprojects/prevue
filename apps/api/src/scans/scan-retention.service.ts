import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
} from '@nestjs/common';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { resolvePagination, wantsPagination, type PaginatedResult } from '../common/pagination.js';
import { getEvidenceDir, getEvidenceQuarantineDir, isInside } from '../database/storage-paths.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { readCheckpoint } from './scan-orchestration.js';
import {
  isActiveRetentionStatus,
  isTerminalRetentionStatus,
  readRetentionConfig,
  recyclePurgeAfter,
  selectScansToRecycle,
} from './scan-retention.js';
import type { ListScansDto } from './dto/list-scans.dto.js';
import type { ScanSummary } from './scans.service.js';

export type RecycledScanSummary = ScanSummary & {
  deletedAt: Date;
  purgeAfter: Date;
  restorable: boolean;
};

@Injectable()
export class ScanRetentionService implements OnModuleDestroy {
  private readonly logger = new Logger(ScanRetentionService.name);
  private cleanupTimer: NodeJS.Timeout | null = null;
  private stopped = false;
  private cleanupChain: Promise<void> = Promise.resolve();

  constructor(private readonly prisma: PrismaService) {}

  // Called once this process owns the data folder and the port.
  startCleanup(): void {
    const config = readRetentionConfig();
    this.cleanupTimer = setInterval(() => {
      void this.runCleanup().catch((error: unknown) => {
        this.logger.error(
          `Scheduled scan cleanup failed: ${error instanceof Error ? error.message : 'unknown error'}`,
        );
      });
    }, config.cleanupIntervalMs);
    this.cleanupTimer.unref?.();

    setImmediate(() => {
      void this.runCleanup().catch((error: unknown) => {
        this.logger.error(
          `Startup scan cleanup failed: ${error instanceof Error ? error.message : 'unknown error'}`,
        );
      });
    });
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.cleanupTimer !== null) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    // A cleanup in progress must finish before another process may take over the data folder.
    await this.cleanupChain;
  }

  async listRecycled(
    query: ListScansDto = {},
  ): Promise<RecycledScanSummary[] | PaginatedResult<RecycledScanSummary>> {
    const where = { deletedAt: { not: null }, purgeAfter: { not: null } };
    const select = {
      id: true,
      targetApplicationId: true,
      status: true,
      currentStage: true,
      progressPercent: true,
      failureReason: true,
      startedAt: true,
      finishedAt: true,
      createdAt: true,
      updatedAt: true,
      deletedAt: true,
      purgeAfter: true,
      standardScanId: true,
      configSnapshot: true,
      targetApplication: { select: { baseUrl: true } },
    } as const;

    const toSummary = (
      scan: {
        id: string;
        targetApplicationId: string;
        status: string;
        currentStage: string | null;
        progressPercent: number;
        failureReason: string | null;
        startedAt: Date | null;
        finishedAt: Date | null;
        createdAt: Date;
        updatedAt: Date;
        deletedAt: Date | null;
        purgeAfter: Date | null;
        standardScanId: string | null;
        configSnapshot: string;
        targetApplication: { baseUrl: string };
      },
      problemCount: number,
    ): RecycledScanSummary => ({
      id: scan.id,
      applicationId: scan.targetApplicationId,
      applicationUrl: scan.targetApplication.baseUrl,
      problemCount,
      status: scan.status,
      currentStage: scan.currentStage,
      progressPercent: scan.progressPercent,
      failureReason: scan.failureReason,
      startedAt: scan.startedAt,
      finishedAt: scan.finishedAt,
      createdAt: scan.createdAt,
      updatedAt: scan.updatedAt,
      deletedAt: scan.deletedAt as Date,
      purgeAfter: scan.purgeAfter as Date,
      restorable: (scan.purgeAfter as Date).getTime() > Date.now(),
    });

    if (!wantsPagination(query)) {
      const scans = await this.prisma.scan.findMany({
        where,
        orderBy: { deletedAt: 'desc' },
        select,
      });
      const problemCounts = await this.countProblemsForScans(scans);
      return scans.map((scan) => toSummary(scan, problemCounts.get(scan.id) ?? 0));
    }

    const { page, limit, skip } = resolvePagination(query);
    const [total, scans] = await Promise.all([
      this.prisma.scan.count({ where }),
      this.prisma.scan.findMany({
        where,
        orderBy: { deletedAt: 'desc' },
        skip,
        take: limit,
        select,
      }),
    ]);
    const problemCounts = await this.countProblemsForScans(scans);
    return {
      items: scans.map((scan) => toSummary(scan, problemCounts.get(scan.id) ?? 0)),
      page,
      limit,
      total,
    };
  }

  private async countProblemsForScans(
    scans: Array<{ id: string; standardScanId: string | null; configSnapshot: string }>,
  ): Promise<Map<string, number>> {
    const idsByScan = new Map<string, string[]>();
    const allIds = new Set<string>();
    for (const scan of scans) {
      const ids = [scan.id];
      const linked = scan.standardScanId ?? readCheckpoint(scan.configSnapshot).standardScanId;
      if (linked) {
        ids.push(linked);
      }
      idsByScan.set(scan.id, ids);
      for (const id of ids) {
        allIds.add(id);
      }
    }

    const grouped =
      allIds.size === 0
        ? []
        : await this.prisma.finding.groupBy({
            by: ['scanId'],
            where: { scanId: { in: [...allIds] } },
            _count: { _all: true },
          });
    const countByScanId = new Map(grouped.map((row) => [row.scanId, row._count._all]));
    const problemCounts = new Map<string, number>();
    for (const scan of scans) {
      const ids = idsByScan.get(scan.id) ?? [scan.id];
      problemCounts.set(
        scan.id,
        ids.reduce((total, id) => total + (countByScanId.get(id) ?? 0), 0),
      );
    }
    return problemCounts;
  }

  async restore(id: string): Promise<ScanSummary> {
    const scan = await this.prisma.scan.findUnique({ where: { id } });
    if (scan === null || scan.deletedAt === null) {
      throw new NotFoundException(`Recycled scan ${id} was not found.`);
    }
    if (scan.purgeAfter !== null && scan.purgeAfter.getTime() <= Date.now()) {
      throw new ConflictException('This recycled scan has expired and can no longer be restored.');
    }

    const restored = await this.prisma.scan.updateMany({
      where: {
        id,
        deletedAt: { not: null },
        OR: [{ purgeAfter: null }, { purgeAfter: { gt: new Date() } }],
      },
      data: {
        deletedAt: null,
        purgeAfter: null,
      },
    });
    if (restored.count === 0) {
      throw new ConflictException('This recycled scan could not be restored.');
    }

    const current = await this.prisma.scan.findUnique({ where: { id } });
    if (current === null) {
      throw new NotFoundException(`Scan ${id} was not found.`);
    }
    return {
      id: current.id,
      applicationId: current.targetApplicationId,
      status: current.status,
      currentStage: current.currentStage,
      progressPercent: current.progressPercent,
      failureReason: current.failureReason,
      startedAt: current.startedAt,
      finishedAt: current.finishedAt,
      createdAt: current.createdAt,
      updatedAt: current.updatedAt,
    };
  }

  async runCleanup(now: Date = new Date()): Promise<void> {
    const run = this.cleanupChain.then(() => this.executeCleanup(now));
    this.cleanupChain = run.catch(() => undefined);
    await run;
  }

  private async executeCleanup(now: Date): Promise<void> {
    if (this.stopped) {
      return;
    }
    try {
      await this.moveOverflowScansToRecycleBin(now);
      await this.purgeExpiredRecycledScans(now);
      await this.quarantineOrphanEvidenceDirectories();
    } catch (error) {
      this.logger.error(
        `Scan cleanup failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      throw error;
    }
  }

  private async moveOverflowScansToRecycleBin(now: Date): Promise<void> {
    const config = readRetentionConfig();
    const visible = await this.prisma.scan.findMany({
      where: { deletedAt: null },
      select: { id: true, status: true, createdAt: true, deletedAt: true },
    });
    const recycleIds = selectScansToRecycle(visible, config.retainLimit);
    if (recycleIds.length === 0) {
      return;
    }

    const purgeAfter = recyclePurgeAfter(now, config.recycleBinDays);
    for (const scanId of recycleIds) {
      try {
        await this.prisma.$transaction(async (tx) => {
          const current = await tx.scan.findUnique({ where: { id: scanId } });
          if (
            current === null ||
            current.deletedAt !== null ||
            isActiveRetentionStatus(current.status) ||
            !isTerminalRetentionStatus(current.status)
          ) {
            return;
          }
          const referenced = await tx.scan.findFirst({
            where: { standardScanId: scanId, deletedAt: null },
            select: { id: true },
          });
          if (referenced !== null) {
            return;
          }
          await tx.scan.updateMany({
            where: {
              id: scanId,
              deletedAt: null,
              status: { in: ['completed', 'failed', 'cancelled'] },
            },
            data: {
              deletedAt: now,
              purgeAfter,
            },
          });
        });
      } catch (error) {
        this.logger.error(
          `Failed to move scan ${scanId} to the recycle bin: ${
            error instanceof Error ? error.message : 'unknown error'
          }`,
        );
      }
    }
  }

  private async purgeExpiredRecycledScans(now: Date): Promise<void> {
    const expired = await this.prisma.scan.findMany({
      where: {
        deletedAt: { not: null },
        purgeAfter: { lte: now },
        status: { in: ['completed', 'failed', 'cancelled'] },
      },
      select: { id: true },
    });

    for (const scan of expired) {
      try {
        await this.permanentlyDeleteScan(scan.id, now);
      } catch (error) {
        this.logger.error(
          `Failed to permanently delete recycled scan ${scan.id}: ${
            error instanceof Error ? error.message : 'unknown error'
          }`,
        );
      }
    }
  }

  private async permanentlyDeleteScan(scanId: string, now: Date): Promise<void> {
    const evidence = await this.prisma.evidence.findMany({
      where: { scanId },
      select: { relativePath: true },
    });

    const deleted = await this.prisma.$transaction(async (tx) => {
      const current = await tx.scan.findUnique({ where: { id: scanId } });
      if (
        current === null ||
        current.deletedAt === null ||
        current.purgeAfter === null ||
        current.purgeAfter.getTime() > now.getTime() ||
        isActiveRetentionStatus(current.status) ||
        !isTerminalRetentionStatus(current.status)
      ) {
        return false;
      }

      const referenced = await tx.scan.findFirst({
        where: { standardScanId: scanId },
        select: { id: true },
      });
      if (referenced !== null) {
        return false;
      }

      await tx.scan.updateMany({
        where: { parentScanId: scanId },
        data: { parentScanId: null },
      });
      await tx.scan.delete({ where: { id: scanId } });
      return true;
    });

    if (!deleted) {
      return;
    }

    this.deleteScanEvidenceFiles(
      scanId,
      evidence.map((item) => item.relativePath),
    );
  }

  private deleteScanEvidenceFiles(scanId: string, relativePaths: string[]): void {
    const evidenceDir = getEvidenceDir();
    const scanDir = resolve(evidenceDir, scanId);
    if (isInside(evidenceDir, scanDir) && existsSync(scanDir)) {
      try {
        rmSync(scanDir, { recursive: true, force: true });
      } catch (error) {
        this.logger.error(
          `Failed to delete evidence directory for scan ${scanId}: ${
            error instanceof Error ? error.message : 'unknown error'
          }`,
        );
      }
    }

    for (const relativePath of relativePaths) {
      const normalized = relativePath.replaceAll('\\', '/');
      if (!normalized.startsWith(`${scanId}/`)) {
        this.logger.error(
          `Skipped evidence path ${relativePath} because it does not belong to scan ${scanId}.`,
        );
        continue;
      }
      const absolutePath = resolve(evidenceDir, normalized);
      if (!isInside(evidenceDir, absolutePath) || !existsSync(absolutePath)) {
        continue;
      }
      try {
        rmSync(absolutePath, { force: true });
      } catch (error) {
        this.logger.error(
          `Failed to delete evidence file ${relativePath}: ${
            error instanceof Error ? error.message : 'unknown error'
          }`,
        );
      }
    }
  }

  private async quarantineOrphanEvidenceDirectories(): Promise<void> {
    const evidenceDir = getEvidenceDir();
    if (!existsSync(evidenceDir)) {
      return;
    }

    // Folders are listed before scan IDs, so a scan that starts in between is not mistaken for an orphan.
    const entries = readdirSync(evidenceDir, { withFileTypes: true }).filter((entry) => entry.isDirectory());
    const scanIds = new Set(
      (await this.prisma.scan.findMany({ select: { id: true } })).map((scan) => scan.id),
    );
    const batchDir = resolve(getEvidenceQuarantineDir(), new Date().toISOString().replace(/[:.]/g, '-'));
    for (const entry of entries) {
      if (scanIds.has(entry.name)) {
        continue;
      }
      const orphanDir = resolve(evidenceDir, entry.name);
      if (!isInside(evidenceDir, orphanDir)) {
        continue;
      }
      try {
        mkdirSync(batchDir, { recursive: true });
        renameSync(orphanDir, resolve(batchDir, entry.name));
        this.logger.warn(`Moved unmatched evidence folder ${entry.name} to quarantine for review.`);
      } catch (error) {
        this.logger.error(
          `Failed to quarantine unmatched evidence folder ${entry.name}: ${
            error instanceof Error ? error.message : 'unknown error'
          }`,
        );
      }
    }
  }
}
