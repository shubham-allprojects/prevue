import { Injectable, NotFoundException } from '@nestjs/common';
import { resolvePagination, type PaginatedResult } from '../common/pagination.js';
import { resolveDiscoveryLimits, type DiscoveryLimits } from '../discovery/discovery-limits.js';
import { Prisma } from '../generated/prisma/client.js';
import { FindingGroupingService } from '../findings/finding-grouping.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { GetScanDto, ListScansDto } from './dto/list-scans.dto.js';
import { ScanControl } from './scan-control.js';
import { readScanBrowserPlan } from '../browser/scan-browser.js';
import { readPerformanceSummary } from '../performance/native-metrics.js';
import { readCheckpoint } from './scan-orchestration.js';
import { ACTIVE_SCAN_STATUSES } from './scan-progress.js';
import { countGroupedProblemsForScans } from './scan-problem-counts.js';
import { toScanSummary, withRemainingEstimate } from './scan-summary.js';
import type { PaginatedScans, ScanDetails, ScanSummary } from './scan-types.js';

export type PaginatedScanDetails = Omit<ScanDetails, 'routes' | 'elements' | 'testResults'> & {
  routes: PaginatedResult<ScanDetails['routes'][number]>;
  elements: PaginatedResult<ScanDetails['elements'][number]>;
  testResults: PaginatedResult<ScanDetails['testResults'][number]>;
};

export function readScanLimits(configSnapshot: string): DiscoveryLimits {
  try {
    const parsed = JSON.parse(configSnapshot) as Partial<DiscoveryLimits>;
    return resolveDiscoveryLimits(parsed);
  } catch {
    return resolveDiscoveryLimits();
  }
}

@Injectable()
export class ScanReadsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scanControl: ScanControl,
    private readonly findingGrouping: FindingGroupingService,
  ) {}

  async findAll(query: ListScansDto = {}): Promise<PaginatedScans> {
    const where = {
      deletedAt: null,
      ...(query.applicationId ? { targetApplicationId: query.applicationId } : {}),
    };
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
      restoredAt: true,
      configSnapshot: true,
      standardScanId: true,
      targetApplication: { select: { baseUrl: true } },
    } as const;

    const { page, limit, skip } = resolvePagination(query);
    const applicationFilter = query.applicationId
      ? Prisma.sql`AND "targetApplicationId" = ${query.applicationId}`
      : Prisma.empty;
    const [countRows, activeScan, pageRows] = await Promise.all([
      this.prisma.$queryRaw<Array<{ total: number | bigint }>>`
        SELECT COUNT(*) AS total FROM "Scan"
        WHERE "deletedAt" IS NULL ${applicationFilter}
      `,
      this.prisma.scan.findFirst({
        where: {
          ...where,
          status: { in: [...ACTIVE_SCAN_STATUSES] },
        },
        select: { id: true },
      }),
      this.prisma.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "Scan"
        WHERE "deletedAt" IS NULL ${applicationFilter}
        ORDER BY "historyAt" DESC, "createdAt" DESC, "id" DESC
        LIMIT ${limit} OFFSET ${skip}
      `,
    ]);
    const pageIds = pageRows.map((scan) => scan.id);
    const pageScans =
      pageIds.length === 0
        ? []
        : await this.prisma.scan.findMany({
            where: { id: { in: pageIds } },
            select,
          });
    const scansById = new Map(pageScans.map((scan) => [scan.id, scan]));
    const scans = pageIds.flatMap((id) => {
      const scan = scansById.get(id);
      return scan === undefined ? [] : [scan];
    });

    return {
      items: await this.toScanSummaries(scans),
      page,
      limit,
      total: Number(countRows[0]?.total ?? 0),
      hasActiveScan: activeScan !== null,
    };
  }

  async findOne(id: string): Promise<ScanSummary> {
    const scan = await this.prisma.scan.findUnique({
      where: { id },
      select: {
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
        restoredAt: true,
        deletedAt: true,
        configSnapshot: true,
        standardScanId: true,
        targetApplication: { select: { baseUrl: true } },
        aiUsage: true,
      },
    });
    if (scan === null || scan.deletedAt !== null) {
      throw new NotFoundException(`Scan ${id} was not found.`);
    }
    const [summary, activeScan] = await Promise.all([
      this.withRemainingEstimate(
        toScanSummary(scan, {
          applicationUrl: scan.targetApplication.baseUrl,
          problemCount: await this.countProblems(scan.id, scan.configSnapshot, scan.standardScanId),
          health: await this.findingGrouping.healthForScan({
            scanId: scan.id,
            standardScanId:
              scan.standardScanId ?? readCheckpoint(scan.configSnapshot).standardScanId ?? null,
            status: scan.status,
            failureReason: scan.failureReason,
          }),
          aiUsage: scan.aiUsage,
        }),
        scan,
      ),
      this.prisma.scan.findFirst({
        where: { status: { in: [...ACTIVE_SCAN_STATUSES] }, deletedAt: null },
        select: { id: true },
      }),
    ]);
    let browsers = summary.browsers ?? null;
    let performance = summary.performance ?? null;
    if ((browsers === null || performance === null) && scan.standardScanId !== null) {
      const standard = await this.prisma.scan.findUnique({
        where: { id: scan.standardScanId },
        select: { configSnapshot: true },
      });
      browsers = browsers ?? readScanBrowserPlan(standard?.configSnapshot ?? '');
      performance = performance ?? readPerformanceSummary(standard?.configSnapshot ?? '');
    }
    return {
      ...summary,
      browsers,
      performance,
      hasActiveScan: activeScan !== null || this.scanControl.activeScanId() !== null,
    };
  }

  async findDetailsPage(id: string, query: GetScanDto): Promise<PaginatedScanDetails> {
    const details = await this.readScanSummaryDetails(id);
    const { page, limit, skip } = resolvePagination(query);
    const sourceScanId = details.sourceScanId;
    const [routeTotal, routes, elementTotal, elements, testResultTotal, testResults] =
      await Promise.all([
        this.prisma.discoveredRoute.count({ where: { scanId: sourceScanId } }),
        this.prisma.discoveredRoute.findMany({
          where: { scanId: sourceScanId },
          orderBy: { createdAt: 'asc' },
          skip,
          take: limit,
        }),
        this.prisma.discoveredElement.count({ where: { scanId: sourceScanId } }),
        this.prisma.discoveredElement.findMany({
          where: { scanId: sourceScanId },
          orderBy: { createdAt: 'asc' },
          skip,
          take: limit,
        }),
        this.prisma.testResult.count({ where: { scanId: sourceScanId } }),
        this.prisma.testResult.findMany({
          where: { scanId: sourceScanId },
          orderBy: { createdAt: 'asc' },
          skip,
          take: limit,
        }),
      ]);

    return {
      ...details.summary,
      limits: details.limits,
      routes: {
        items: routes.map((route) => ({
          id: route.id,
          url: route.url,
          httpStatus: route.httpStatus,
          title: route.title,
          discoverySource: route.discoverySource,
        })),
        page,
        limit,
        total: routeTotal,
      },
      elements: {
        items: elements.map((element) => ({
          id: element.id,
          routeId: element.routeId,
          role: element.role,
          name: element.name,
          selectorHint: element.selectorHint,
          isInteractive: element.isInteractive,
        })),
        page,
        limit,
        total: elementTotal,
      },
      testResults: {
        items: testResults.map((result) => ({
          id: result.id,
          checkId: result.checkId,
          target: result.target,
          outcome: result.outcome,
        })),
        page,
        limit,
        total: testResultTotal,
      },
    };
  }

  private async readScanSummaryDetails(id: string): Promise<{
    summary: ScanSummary;
    limits: DiscoveryLimits;
    sourceScanId: string;
  }> {
    const scan = await this.prisma.scan.findUnique({
      where: { id },
      include: { aiUsage: true },
    });
    if (scan === null || scan.deletedAt !== null) {
      throw new NotFoundException(`Scan ${id} was not found.`);
    }

    const sourceScanId =
      scan.standardScanId === null
        ? scan.id
        : ((
            await this.prisma.scan.findUnique({
              where: { id: scan.standardScanId },
              select: { id: true },
            })
          )?.id ?? scan.id);

    return {
      summary: await this.withRemainingEstimate(
        toScanSummary(scan, { aiUsage: scan.aiUsage }),
        scan,
      ),
      limits: readScanLimits(scan.configSnapshot),
      sourceScanId,
    };
  }

  private withRemainingEstimate(
    summary: ScanSummary,
    scan: {
      id: string;
      targetApplicationId: string;
      status: string;
      progressPercent: number;
      startedAt: Date | null;
      configSnapshot?: string;
    },
  ): Promise<ScanSummary> {
    const pausedMs =
      this.scanControl.activeScanId() === scan.id ? this.scanControl.pausedDurationMs() : 0;
    return withRemainingEstimate(this.prisma, summary, scan, pausedMs);
  }

  private async toScanSummaries(
    scans: Array<{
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
      restoredAt?: Date | null;
      configSnapshot: string;
      standardScanId: string | null;
      targetApplication: { baseUrl: string };
    }>,
  ): Promise<ScanSummary[]> {
    const problemCounts = await countGroupedProblemsForScans(this.findingGrouping, scans);
    return scans.map((scan) =>
      toScanSummary(scan, {
        applicationUrl: scan.targetApplication.baseUrl,
        problemCount: problemCounts.get(scan.id) ?? 0,
        aiUsage: null,
      }),
    );
  }

  private async countProblems(
    scanId: string,
    configSnapshot: string,
    standardScanId: string | null = null,
  ): Promise<number> {
    const counts = await countGroupedProblemsForScans(this.findingGrouping, [
      { id: scanId, standardScanId, configSnapshot },
    ]);
    return counts.get(scanId) ?? 0;
  }
}
