import { createHash } from 'node:crypto';
import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { resolvePagination } from '../common/pagination.js';
import type { FindingGroupingService } from '../findings/finding-grouping.service.js';
import type { ListScansDto } from './dto/list-scans.dto.js';
import { countGroupedProblemsForScans } from './scan-problem-counts.js';
import type {
  RecycleBinCount,
  RecycleBinPage,
  RecycledScanSummary,
} from './scan-retention.types.js';

// The count and every page use the same filter, so they always describe the same records.
const RECYCLED_WHERE = { deletedAt: { not: null }, purgeAfter: { not: null } };
// Scans moved together share one removal time. The extra keys keep their order fixed across pages.
const RECYCLED_ORDER = [
  { deletedAt: 'desc' as const },
  { createdAt: 'desc' as const },
  { id: 'desc' as const },
];

const RECYCLED_VERSION_BATCH = 100;
const RECYCLED_KEYS = {
  where: RECYCLED_WHERE,
  orderBy: { id: 'asc' as const },
  take: RECYCLED_VERSION_BATCH,
  select: { id: true, deletedAt: true },
};

// The version changes whenever the set of recycled scans changes, even if the total does not.
// Keys are read in batches so the count endpoint never loads the whole recycle bin at once.
export async function describeRecycled(
  prisma: Pick<PrismaService, 'scan'> | Prisma.TransactionClient,
): Promise<RecycleBinCount> {
  const hash = createHash('sha256');
  let total = 0;
  let cursor: string | undefined;
  for (;;) {
    const batch = await prisma.scan.findMany({
      ...RECYCLED_KEYS,
      ...(cursor === undefined ? {} : { cursor: { id: cursor }, skip: 1 }),
    });
    if (batch.length === 0) {
      break;
    }
    for (const scan of batch) {
      hash.update(`${scan.id}:${scan.deletedAt?.getTime()}\n`);
    }
    total += batch.length;
    cursor = batch[batch.length - 1]?.id;
    if (batch.length < RECYCLED_VERSION_BATCH) {
      break;
    }
  }
  return { total, version: hash.digest('hex').slice(0, 16) };
}

export async function listRecycledScans(
  prisma: PrismaService,
  findingGrouping: FindingGroupingService,
  query: ListScansDto = {},
): Promise<RecycleBinPage> {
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

  const { page, limit, skip } = resolvePagination(query);
  const [recycled, scans] = await prisma.$transaction(async (tx) => {
    const summary = await describeRecycled(tx);
    const pageScans = await tx.scan.findMany({
      where: RECYCLED_WHERE,
      orderBy: RECYCLED_ORDER,
      skip,
      take: limit,
      select,
    });
    return [summary, pageScans] as const;
  });
  const problemCounts = await countGroupedProblemsForScans(findingGrouping, scans);
  return {
    items: scans.map((scan) => toSummary(scan, problemCounts.get(scan.id) ?? 0)),
    page,
    limit,
    ...recycled,
  };
}
