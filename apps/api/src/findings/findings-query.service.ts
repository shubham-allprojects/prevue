import { Injectable, NotFoundException } from '@nestjs/common';
import { resolveStoredEvidenceFile } from '../browser/evidence-files.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { resolvePagination, type PaginatedResult } from '../common/pagination.js';
import { CompareFindingsDto } from './dto/compare-findings.dto.js';
import { ListFindingsDto } from './dto/list-findings.dto.js';
import {
  FINDING_MODULE_ORDER,
  FINDING_SEVERITY_ORDER,
  FINDING_STATUS_ORDER,
  sortKnownValues,
} from './findings-list-query.js';
import { FindingGroupingService } from './finding-grouping.service.js';
import { filterFindingGroups, pageFindingGroups } from './findings-grouped-list.js';
import {
  toGroupedResponse,
  toGroupedSummary,
  type GroupedFindingResponse,
  type GroupedFindingSummary,
} from './finding-group-view.js';
import {
  FindingsResponseService,
  type FindingFilterOptions,
  type FindingResponse,
  type FindingSummaryResponse,
} from './findings-response.service.js';
import { compareFindings } from './findings-compare.js';
import {
  buildFindingListWhere,
  resolveFindingScanIds,
  visibleFindingComparisonWhere,
} from './findings-list-where.js';
import { loadFindingRows, loadFindingSummaryRows } from './findings-row-loader.js';

export type { FindingFilterOptions, FindingResponse, FindingSummaryResponse };

type FindingListItem =
  FindingResponse | FindingSummaryResponse | GroupedFindingResponse | GroupedFindingSummary;

@Injectable()
export class FindingsQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly responses: FindingsResponseService,
    private readonly grouping: FindingGroupingService,
  ) {}

  async findAll(query: ListFindingsDto): Promise<FindingResponse[]> {
    const findings = await loadFindingRows(this.prisma, query);
    return this.responses.toResponses(findings);
  }

  async list(query: ListFindingsDto): Promise<PaginatedResult<FindingListItem>> {
    const { page, limit } = resolvePagination(query);
    if (!query.scanId) {
      return this.listUngrouped(query, page, limit);
    }

    const matchedIds = await this.matchedFindingIds({ ...query, severity: undefined });
    const scanIds = (await resolveFindingScanIds(this.prisma, query.scanId)) ?? [query.scanId];
    if (query.view === 'summary') {
      const rows = await loadFindingSummaryRows(
        this.prisma,
        { ...query, q: undefined, severity: undefined },
        { where: await this.scopeWhere(query, scanIds) },
      );
      const summaries = await this.responses.toSummaryResponses(rows);
      const summaryById = new Map(summaries.map((item) => [item.id, item]));
      const groups = filterFindingGroups(
        this.grouping.group(
          rows.flatMap((row) => {
            const summary = summaryById.get(row.id);
            return summary
              ? [{ ...summary, rootCause: row.rootCause, evidenceNotes: row.evidenceNotes }]
              : [];
          }),
        ),
        matchedIds,
        query.severity,
      );
      return pageFindingGroups(
        groups.map((group) =>
          toGroupedSummary({
            ...group,
            primary: summaryById.get(group.primary.id) ?? group.primary,
            occurrences: group.occurrences.flatMap((item) => {
              const summary = summaryById.get(item.id);
              return summary ? [summary] : [];
            }),
          }),
        ),
        page,
        limit,
        query,
      );
    }

    const rows = await loadFindingRows(
      this.prisma,
      { ...query, q: undefined, severity: undefined },
      { where: await this.scopeWhere(query, scanIds) },
    );
    const groups = filterFindingGroups(
      this.grouping.group(await this.responses.toResponses(rows)),
      matchedIds,
      query.severity,
    );
    return pageFindingGroups(groups.map(toGroupedResponse), page, limit, query);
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
    const scanIds = (await resolveFindingScanIds(this.prisma, finding.scanId)) ?? [finding.scanId];
    const rows = await this.prisma.finding.findMany({
      where: {
        scanId: { in: scanIds },
        ...visibleFindingComparisonWhere(),
      },
      include: {
        scan: true,
        evidence: { orderBy: { createdAt: 'asc' } },
      },
    });
    const responses = await this.responses.toResponses(rows);
    const group = this.grouping
      .group(responses)
      .find((item) => item.occurrences.some((occurrence) => occurrence.id === finding.id));
    if (group === undefined) {
      const [response] = await this.responses.toResponses([finding]);
      return response;
    }
    return toGroupedResponse(group);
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

  compare(query: CompareFindingsDto) {
    return compareFindings(this.prisma, query, (listQuery) => this.findAll(listQuery));
  }

  private async listUngrouped(
    query: ListFindingsDto,
    page: number,
    limit: number,
  ): Promise<PaginatedResult<FindingListItem>> {
    const where = await buildFindingListWhere(this.prisma, query);
    const skip = (page - 1) * limit;
    if (query.view === 'summary') {
      const [total, findings] = await Promise.all([
        this.prisma.finding.count({ where }),
        loadFindingSummaryRows(this.prisma, query, { skip, take: limit, where }),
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
      loadFindingRows(this.prisma, query, { skip, take: limit, where }),
    ]);
    return {
      items: await this.responses.toResponses(findings),
      page,
      limit,
      total,
    };
  }

  private async matchedFindingIds(query: ListFindingsDto): Promise<Set<string>> {
    const where = await buildFindingListWhere(this.prisma, query);
    const rows = await this.prisma.finding.findMany({ where, select: { id: true } });
    return new Set(rows.map((row) => row.id));
  }

  private async scopeWhere(
    query: ListFindingsDto,
    scanIds: string[],
  ): Promise<Prisma.FindingWhereInput> {
    void scanIds;
    return buildFindingListWhere(this.prisma, {
      ...query,
      q: undefined,
      severity: undefined,
      scanId: query.scanId,
      applicationId: undefined,
    });
  }
}
