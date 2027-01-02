import { HttpException, Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { currentClientIp } from '../common/request-context.js';
import {
  isPublicMode,
  PUBLIC_SCAN_COOLDOWN_MS,
  PUBLIC_SCAN_LIMIT,
  PUBLIC_SCAN_WINDOW_MS,
} from '../common/public-mode.js';
import { ACTIVE_SCAN_STATUSES } from './scan-progress.js';

const LIMIT_MESSAGE = 'This public demo allows 5 scans per IP every 24 hours. Try again later.';
const COOLDOWN_MESSAGE = 'Please wait a minute before starting another scan.';
const QUEUED_MESSAGE = 'You already have a scan in progress. Wait for it to finish.';

@Injectable()
export class PublicScanQuotaService {
  constructor(private readonly prisma: PrismaService) {}

  async assertCanStart(tx: Prisma.TransactionClient = this.prisma): Promise<string | null> {
    if (!isPublicMode()) {
      return null;
    }
    const clientIp = currentClientIp();
    const now = Date.now();
    const windowStart = new Date(now - PUBLIC_SCAN_WINDOW_MS);
    await tx.scanSubmission.deleteMany({
      where: { createdAt: { lt: new Date(now - PUBLIC_SCAN_WINDOW_MS * 2) } },
    });

    const recent = await tx.scanSubmission.findMany({
      where: { clientIp, createdAt: { gte: windowStart } },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true, scanId: true },
    });
    if (recent.length >= PUBLIC_SCAN_LIMIT) {
      throw tooMany(LIMIT_MESSAGE);
    }
    const latest = recent[0];
    if (latest !== undefined && now - latest.createdAt.getTime() < PUBLIC_SCAN_COOLDOWN_MS) {
      throw tooMany(COOLDOWN_MESSAGE);
    }

    const activeIds = recent.flatMap((row) => (row.scanId === null ? [] : [row.scanId]));
    if (activeIds.length > 0) {
      const active = await tx.scan.findFirst({
        where: {
          id: { in: activeIds },
          status: { in: [...ACTIVE_SCAN_STATUSES] },
          deletedAt: null,
        },
        select: { id: true },
      });
      if (active !== null) {
        throw tooMany(QUEUED_MESSAGE);
      }
    }
    return clientIp;
  }

  async recordStart(
    clientIp: string | null,
    scanId: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    if (clientIp === null) {
      return;
    }
    await tx.scanSubmission.create({
      data: { clientIp, scanId },
    });
  }
}

function tooMany(message: string): HttpException {
  return new HttpException({ statusCode: 429, error: 'Too Many Requests', message }, 429);
}
