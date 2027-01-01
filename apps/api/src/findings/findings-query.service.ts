import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { resolveStoredEvidenceFile } from '../browser/evidence-files.js';
import {
  Prisma,
  type FindingComparison,
  type FindingModule,
  type FindingSeverity,
  type FindingStatus,
} from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { resolvePagination, type PaginatedResult } from '../common/pagination.js';
import { CompareFindingsDto } from './dto/compare-findings.dto.js';
import { ListFindingsDto } from './dto/list-findings.dto.js';
import {
  FINDING_MODULE_ORDER,
  FINDING_SEVERITY_ORDER,
  FINDING_STATUS_ORDER,
  findingFtsMatch,
  findingSearchNeedles,
  findingSearchWhere,
  sortKnownValues,
} from './findings-list-query.js';
import { compareFingerprints } from './intelligence.js';
import {
  FindingsResponseService,
  type FindingFilterOptions,
  type FindingResponse,
  type FindingSummaryResponse,
} from './findings-response.service.js';

export type { FindingFilterOptions, FindingResponse, FindingSummaryResponse };

const MAX_SEARCH_MATCHES = 5_000;

type FindingListItem = FindingResponse | FindingSummaryResponse;

@Injectable()
export class FindingsQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly responses: FindingsResponseService,
  ) {}

  async findAll(query: ListFindingsDto): Promise<FindingResponse[]> {
    const findings = await this.loadFindingRows(query);
    return this.responses.toResponses(findings);
  }

  async list(query: ListFindingsDto): Promise<PaginatedResult<FindingListItem>> {
    const where = await this.buildFindingListWhere(query);
    const { page, limit, skip } = resolvePagination(query);
    if (query.view === 'summary') {
      const [total, findings] = await Promise.all([
        this.prisma.finding.count({ where }),
        this.loadFindingSummaryRows(query, { skip, take: limit, where }),
      ]);
      return {
        items: await this.responses.toSummaryResponses(findings),
        page,
        limit,
        total,
      };
    }

    const [total, findings] = await Promise.all([
      this.prisma.finding.count({ where }),
      this.loadFindingRows(query, { skip, take: limit, where }),
    ]);

    return {
      items: await this.responses.toResponses(findings),
      page,
      limit,
      total,
    };
  }

  async filterOptions(scanId: string): Promise<FindingFilterOptions> {
    const scan = await this.prisma.scan.findUnique({
      where: { id: scanId },
      select: { id: true, deletedAt: true, standardScanId: true },
    });
    if (scan === null || scan.deletedAt !== null) {
      throw new NotFoundException(`Scan ${scanId} was not found.`);
    }

    const scanIds = scan.standardScanId ? [scan.id, scan.standardScanId] : [scan.id];
    const where = { scanId: { in: scanIds } };
    const [severities, statuses, modules] = await Promise.all([
      this.prisma.finding.groupBy({ by: ['severity'], where }),
      this.prisma.finding.groupBy({ by: ['status'], where }),
      this.prisma.finding.groupBy({ by: ['module'], where }),
    ]);

    return {
      severities: sortKnownValues(
        severities.map((row) => row.severity),
        FINDING_SEVERITY_ORDER,
      ),
      statuses: sortKnownValues(
        statuses.map((row) => row.status),
        FINDING_STATUS_ORDER,
      ),
      modules: sortKnownValues(
        modules.map((row) => row.module),
        FINDING_MODULE_ORDER,
      ),
    };
  }

  async findOne(id: string): Promise<FindingResponse> {
    const finding = await this.prisma.finding.findUnique({
      where: { id },
      include: {
        scan: true,
        evidence: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (finding === null || finding.scan.deletedAt !== null) {
      throw new NotFoundException(`Finding ${id} was not found.`);
    }
    const [response] = await this.responses.toResponses([finding]);
    return response;
  }

  async getEvidenceFile(
    findingId: string,
    evidenceId: string,
  ): Promise<{
    absolutePath: string;
    fileName: string;
    contentType: string;
    byteSize: number;
  }> {
    const finding = await this.prisma.finding.findUnique({
      where: { id: findingId },
      include: { evidence: true, scan: true },
    });
    if (finding === null || finding.scan.deletedAt !== null) {
      throw new NotFoundException(`Finding ${findingId} was not found.`);
    }

    const supporting = await this.responses.supportingEvidence(finding);
    const evidence = supporting.find((item) => item.id === evidenceId);
    if (evidence === undefined) {
      throw new NotFoundException(`Evidence ${evidenceId} was not found for finding ${findingId}.`);
    }

    const stored = resolveStoredEvidenceFile(evidence.relativePath);
    if (stored === null) {
      throw new NotFoundException(`Evidence file for ${evidenceId} is unavailable.`);
    }

    return {
      absolutePath: stored.absolutePath,
      fileName: stored.fileName,
      contentType: evidence.contentType || 'application/octet-stream',
      byteSize: stored.byteSize,
    };
  }

  async compare(query: CompareFindingsDto): Promise<{
    scanId: string;
    baselineScanId: string;
    introduced: FindingResponse[];
    persistent: FindingResponse[];
    resolved: FindingResponse[];
    reopened: FindingResponse[];
  }> {
    const scan = await this.prisma.scan.findUnique({ where: { id: query.scanId } });
    if (scan === null || scan.deletedAt !== null) {
      throw new NotFoundException(`Scan ${query.scanId} was not found.`);
    }
    const baselineScanId = query.baselineScanId ?? scan.parentScanId;
    if (baselineScanId === null || baselineScanId === undefined) {
      throw new BadRequestException('A baseline scan is required for comparison.');
    }
    const baseline = await this.prisma.scan.findUnique({ where: { id: baselineScanId } });
    if (baseline === null || baseline.deletedAt !== null) {
      throw new NotFoundException(`Scan ${baselineScanId} was not found.`);
    }
    if (baseline.targetApplicationId !== scan.targetApplicationId) {
      throw new BadRequestException(
        'Findings can only be compared across scans of the same application.',
      );
    }

    const currentFindings = await this.findAll({ scanId: scan.id });
    const baselineFindings = await this.findAll({ scanId: baselineScanId });
    const currentActionable = currentFindings.filter((finding) => finding.status !== 'resolved');
    const comparison = compareFingerprints(
      currentActionable.map((finding) => finding.fingerprint),
      baselineFindings.map((finding) => ({
        fingerprint: finding.fingerprint,
        status: finding.status,
      })),
    );
    const resolvedCopies = currentFindings.filter((finding) => finding.comparison === 'resolved');

    return {
      scanId: scan.id,
      baselineScanId,
      introduced: currentActionable.filter((finding) =>
        comparison.introduced.includes(finding.fingerprint),
      ),
      persistent: currentActionable.filter((finding) =>
        comparison.persistent.includes(finding.fingerprint),
      ),
      reopened: currentActionable.filter((finding) =>
        comparison.reopened.includes(finding.fingerprint),
      ),
      resolved:
        resolvedCopies.length > 0
          ? resolvedCopies
          : baselineFindings.filter((finding) => comparison.resolved.includes(finding.fingerprint)),
    };
  }

  private sortOrder(query: ListFindingsDto): Prisma.FindingOrderByWithRelationInput {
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

  private async loadFindingRows(
    query: ListFindingsDto,
    pagination?: { skip: number; take: number; where: Prisma.FindingWhereInput },
  ) {
    const where = pagination?.where ?? (await this.buildFindingListWhere(query));
    return this.prisma.finding.findMany({
      where,
      include: {
        scan: true,
        evidence: { orderBy: { createdAt: 'asc' as const } },
      },
      orderBy: this.sortOrder(query),
      ...(pagination ? { skip: pagination.skip, take: pagination.take } : {}),
    });
  }

  private async loadFindingSummaryRows(
    query: ListFindingsDto,
    pagination?: { skip: number; take: number; where: Prisma.FindingWhereInput },
  ) {
    const where = pagination?.where ?? (await this.buildFindingListWhere(query));
    return this.prisma.finding.findMany({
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
        scan: { select: { targetApplicationId: true } },
      },
      orderBy: this.sortOrder(query),
      ...(pagination ? { skip: pagination.skip, take: pagination.take } : {}),
    });
  }

  private async buildFindingListWhere(query: ListFindingsDto): Promise<Prisma.FindingWhereInput> {
    const scanIds = await this.resolveFindingScanIds(query.scanId);
    const needles = findingSearchNeedles(query.q ?? '');
    const matchingElementIds =
      needles.length === 0 ? [] : await this.findElementIdsMatchingSearch(scanIds, needles);
    const matchingFindingIds =
      needles.length === 0 ? [] : await this.findFindingIdsMatchingSearch(scanIds, needles);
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
        ? { NOT: { comparison: 'resolved' } }
        : {}),
      scan: {
        ...(scanIds === null && !query.scanId ? { deletedAt: null } : {}),
        ...(query.applicationId ? { targetApplicationId: query.applicationId } : {}),
      },
      ...(searchWhere ?? {}),
    };
  }

  private async findFindingIdsMatchingSearch(
    scanIds: string[] | null,
    needles: string[],
  ): Promise<string[]> {
    const match = findingFtsMatch(needles);
    if (match === null || (scanIds !== null && scanIds.length === 0)) {
      return [];
    }
    const rows =
      scanIds === null
        ? await this.prisma.$queryRaw<Array<{ findingId: string }>>`
            SELECT "findingId" FROM "FindingFts" WHERE "FindingFts" MATCH ${match}
            LIMIT ${MAX_SEARCH_MATCHES}
          `
        : await this.prisma.$queryRaw<Array<{ findingId: string }>>`
            SELECT "findingId" FROM "FindingFts"
            WHERE "FindingFts" MATCH ${match}
              AND "scanId" IN (${Prisma.join(scanIds)})
            LIMIT ${MAX_SEARCH_MATCHES}
          `;
    return rows.map((row) => row.findingId);
  }

  private async findElementIdsMatchingSearch(
    scanIds: string[] | null,
    needles: string[],
  ): Promise<string[]> {
    const match = findingFtsMatch(needles);
    const shortNeedles = needles.filter((needle) => needle.length < 3);
    const routeIds = new Set<string>();

    if (match !== null && (scanIds === null || scanIds.length > 0)) {
      const rows =
        scanIds === null
          ? await this.prisma.$queryRaw<Array<{ routeId: string }>>`
              SELECT "routeId" FROM "RouteFts" WHERE "RouteFts" MATCH ${match}
              LIMIT ${MAX_SEARCH_MATCHES}
            `
          : await this.prisma.$queryRaw<Array<{ routeId: string }>>`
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
      const routes = await this.prisma.discoveredRoute.findMany({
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

    const elements = await this.prisma.discoveredElement.findMany({
      where: {
        ...(scanIds === null ? {} : { scanId: { in: scanIds } }),
        routeId: { in: [...routeIds] },
      },
      select: { id: true },
      take: MAX_SEARCH_MATCHES,
    });
    return elements.map((element) => element.id);
  }

  private async resolveFindingScanIds(scanId: string | undefined): Promise<string[] | null> {
    if (scanId === undefined) {
      return null;
    }
    const scan = await this.prisma.scan.findUnique({
      where: { id: scanId },
      select: { id: true, standardScanId: true },
    });
    if (scan?.standardScanId) {
      return [scan.id, scan.standardScanId];
    }
    return [scanId];
  }
}
