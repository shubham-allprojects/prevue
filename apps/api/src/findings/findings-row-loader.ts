import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ListFindingsDto } from './dto/list-findings.dto.js';
import { buildFindingListWhere } from './findings-list-where.js';

export function findingSortOrder(query: ListFindingsDto): Prisma.FindingOrderByWithRelationInput {
  const sortOrder = query.sortOrder ?? 'desc';
  switch (query.sortBy) {
    case 'severity':
      return { severity: sortOrder };
    case 'title':
      return { title: sortOrder };
    case 'status':
      return { status: sortOrder };
    case 'classification':
      return { classification: sortOrder };
    default:
      return { createdAt: sortOrder };
  }
}

export async function loadFindingRows(
  prisma: PrismaService,
  query: ListFindingsDto,
  pagination?: { skip?: number; take?: number; where: Prisma.FindingWhereInput },
) {
  const where = pagination?.where ?? (await buildFindingListWhere(prisma, query));
  return prisma.finding.findMany({
    where,
    include: {
      scan: true,
      evidence: { orderBy: { createdAt: 'asc' as const } },
    },
    orderBy: findingSortOrder(query),
    ...(pagination?.skip !== undefined ? { skip: pagination.skip } : {}),
    ...(pagination?.take !== undefined ? { take: pagination.take } : {}),
  });
}

export async function loadFindingSummaryRows(
  prisma: PrismaService,
  query: ListFindingsDto,
  pagination?: { skip?: number; take?: number; where: Prisma.FindingWhereInput },
) {
  const where = pagination?.where ?? (await buildFindingListWhere(prisma, query));
  return prisma.finding.findMany({
    where,
    select: {
      id: true,
      scanId: true,
      fingerprint: true,
      classification: true,
      module: true,
      severity: true,
      title: true,
      status: true,
      comparison: true,
      createdAt: true,
      updatedAt: true,
      rootCause: true,
      evidenceNotes: true,
      scan: { select: { targetApplicationId: true } },
    },
    orderBy: findingSortOrder(query),
    ...(pagination?.skip !== undefined ? { skip: pagination.skip } : {}),
    ...(pagination?.take !== undefined ? { take: pagination.take } : {}),
  });
}
