import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { findingFtsMatch } from './findings-list-query.js';

const MAX_SEARCH_MATCHES = 5_000;

export async function findFindingIdsMatchingSearch(
  prisma: PrismaService,
  scanIds: string[] | null,
  needles: string[],
): Promise<string[]> {
  const match = findingFtsMatch(needles);
  if (match === null || (scanIds !== null && scanIds.length === 0)) {
    return [];
  }
  const rows =
    scanIds === null
      ? await prisma.$queryRaw<Array<{ findingId: string }>>`
          SELECT "findingId" FROM "FindingFts" WHERE "FindingFts" MATCH ${match}
          LIMIT ${MAX_SEARCH_MATCHES}
        `
      : await prisma.$queryRaw<Array<{ findingId: string }>>`
          SELECT "findingId" FROM "FindingFts"
          WHERE "FindingFts" MATCH ${match}
            AND "scanId" IN (${Prisma.join(scanIds)})
          LIMIT ${MAX_SEARCH_MATCHES}
        `;
  return rows.map((row) => row.findingId);
}

export async function findElementIdsMatchingSearch(
  prisma: PrismaService,
  scanIds: string[] | null,
  needles: string[],
): Promise<string[]> {
  const match = findingFtsMatch(needles);
  const shortNeedles = needles.filter((needle) => needle.length < 3);
  const routeIds = new Set<string>();

  if (match !== null && (scanIds === null || scanIds.length > 0)) {
    const rows =
      scanIds === null
        ? await prisma.$queryRaw<Array<{ routeId: string }>>`
            SELECT "routeId" FROM "RouteFts" WHERE "RouteFts" MATCH ${match}
            LIMIT ${MAX_SEARCH_MATCHES}
          `
        : await prisma.$queryRaw<Array<{ routeId: string }>>`
            SELECT "routeId" FROM "RouteFts"
            WHERE "RouteFts" MATCH ${match}
              AND "scanId" IN (${Prisma.join(scanIds)})
            LIMIT ${MAX_SEARCH_MATCHES}
          `;
    for (const row of rows) {
      routeIds.add(row.routeId);
    }
  }

  if (shortNeedles.length > 0 || match === null) {
    const routes = await prisma.discoveredRoute.findMany({
      where: {
        ...(scanIds === null ? {} : { scanId: { in: scanIds } }),
        OR: (shortNeedles.length > 0 ? shortNeedles : needles).map((needle) => ({
          url: { contains: needle },
        })),
      },
      select: { id: true },
      take: MAX_SEARCH_MATCHES,
    });
    for (const route of routes) {
      routeIds.add(route.id);
    }
  }

  if (routeIds.size === 0) {
    return [];
  }

  const elements = await prisma.discoveredElement.findMany({
    where: {
      ...(scanIds === null ? {} : { scanId: { in: scanIds } }),
      routeId: { in: [...routeIds] },
    },
    select: { id: true },
    take: MAX_SEARCH_MATCHES,
  });
  return elements.map((element) => element.id);
}
