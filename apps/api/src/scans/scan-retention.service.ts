import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
} from '@nestjs/common';
import { FindingGroupingService } from '../findings/finding-grouping.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  isActiveRetentionStatus,
  isTerminalRetentionStatus,
  readRetentionConfig,
  recyclePurgeAfter,
  selectScansToRecycle,
} from './scan-retention.js';
import type { ListScansDto } from './dto/list-scans.dto.js';
import type { ScanSummary } from './scans.service.js';
import {
  deleteScanEvidenceFiles,
  quarantineOrphanEvidenceDirectories,
} from './scan-evidence-cleanup.js';
import { describeRecycled, listRecycledScans } from './scan-recycle-bin.js';
import type { RecycleBinCount, RecycleBinPage } from './scan-retention.types.js';

export type {
  RecycleBinCount,
  RecycleBinPage,
  RecycledScanSummary,
} from './scan-retention.types.js';

@Injectable()
export class ScanRetentionService implements OnModuleDestroy {
  private readonly logger = new Logger(ScanRetentionService.name);
  private cleanupTimer: NodeJS.Timeout | null = null;
  private stopped = false;
  private cleanupChain: Promise<void> = Promise.resolve();

  constructor(
    private readonly prisma: PrismaService,
    private readonly findingGrouping: FindingGroupingService,
  ) {}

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

  async countRecycled(): Promise<RecycleBinCount> {
    return describeRecycled(this.prisma);
  }

  async listRecycled(query: ListScansDto = {}): Promise<RecycleBinPage> {
    return listRecycledScans(this.prisma, this.findingGrouping, query);
  }

  async restore(id: string): Promise<ScanSummary> {
    const scan = await this.prisma.scan.findUnique({ where: { id } });
    if (scan === null || scan.deletedAt === null) {
      throw new NotFoundException(`Recycled scan ${id} was not found.`);
    }
    if (scan.purgeAfter !== null && scan.purgeAfter.getTime() <= Date.now()) {
      throw new ConflictException('This recycled scan has expired and can no longer be restored.');
    }

    const restoredAt = new Date();
    const restored = await this.prisma.scan.updateMany({
      where: {
        id,
        deletedAt: { not: null },
        OR: [{ purgeAfter: null }, { purgeAfter: { gt: restoredAt } }],
      },
      data: {
        deletedAt: null,
        purgeAfter: null,
        restoredAt,
        historyAt: restoredAt,
      },
    });
    if (restored.count === 0) {
      throw new ConflictException('This recycled scan could not be restored.');
    }

    await this.enforceVisibleHistoryLimit(restoredAt);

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
      restoredAt: current.restoredAt,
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

  private async enforceVisibleHistoryLimit(now: Date): Promise<void> {
    const run = this.cleanupChain.then(() => this.moveOverflowScansToRecycleBin(now));
    this.cleanupChain = run.catch(() => undefined);
    await run;
  }

  private async moveOverflowScansToRecycleBin(now: Date): Promise<void> {
    const config = readRetentionConfig();
    const visible = await this.prisma.scan.findMany({
      where: { deletedAt: null },
      select: { id: true, status: true, createdAt: true, restoredAt: true, deletedAt: true },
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

    deleteScanEvidenceFiles(
      this.logger,
      scanId,
      evidence.map((item) => item.relativePath),
    );
  }

  private async quarantineOrphanEvidenceDirectories(): Promise<void> {
    await quarantineOrphanEvidenceDirectories(this.logger, async () => {
      return new Set(
        (await this.prisma.scan.findMany({ select: { id: true } })).map((scan) => scan.id),
      );
    });
  }
}
