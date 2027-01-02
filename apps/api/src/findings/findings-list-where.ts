import {
  type FindingComparison,
  type FindingModule,
  type FindingSeverity,
  type FindingStatus,
  type Prisma,
} from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ListFindingsDto } from './dto/list-findings.dto.js';
import { findingSearchNeedles, findingSearchWhere } from './findings-list-query.js';
import { findElementIdsMatchingSearch, findFindingIdsMatchingSearch } from './findings-search.js';

// Prisma/SQLite `NOT comparison = resolved` drops rows whose comparison is still null.
export function visibleFindingComparisonWhere(): Prisma.FindingWhereInput {
  return {
    AND: [
      {
        OR: [{ comparison: null }, { comparison: { not: 'resolved' } }],
      },
    ],
  };
}

export async function resolveFindingScanIds(
  prisma: PrismaService,
  scanId: string | undefined,
): Promise<string[] | null> {
  if (scanId === undefined) {
    return null;
  }
  const scan = await prisma.scan.findUnique({
    where: { id: scanId },
    select: { id: true, standardScanId: true },
  });
  if (scan?.standardScanId) {
    return [scan.id, scan.standardScanId];
  }
  return [scanId];
}

export async function buildFindingListWhere(
  prisma: PrismaService,
  query: ListFindingsDto,
): Promise<Prisma.FindingWhereInput> {
  const scanIds = await resolveFindingScanIds(prisma, query.scanId);
  const needles = findingSearchNeedles(query.q ?? '');
  const matchingElementIds =
    needles.length === 0 ? [] : await findElementIdsMatchingSearch(prisma, scanIds, needles);
  const matchingFindingIds =
    needles.length === 0 ? [] : await findFindingIdsMatchingSearch(prisma, scanIds, needles);
  const searchWhere = findingSearchWhere(needles, matchingElementIds, matchingFindingIds);

  return {
    scanId: scanIds === null ? query.scanId : { in: scanIds },
    classification: query.classification,
    severity: query.severity as FindingSeverity | undefined,
    status: query.status as FindingStatus | undefined,
    module: query.module as FindingModule | undefined,
    comparison: query.comparison as FindingComparison | undefined,
    // Scan Again used to copy resolved parent findings onto the new scan.
    // Keep those rows stored, but do not list them as this scan's problems.
    ...(query.status === undefined && query.comparison === undefined
      ? visibleFindingComparisonWhere()
      : {}),
    scan: {
      ...(scanIds === null && !query.scanId ? { deletedAt: null } : {}),
      ...(query.applicationId ? { targetApplicationId: query.applicationId } : {}),
    },
    ...(searchWhere ?? {}),
  };
}
