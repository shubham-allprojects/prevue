import { Injectable, NotFoundException } from '@nestjs/common';
import { microsToUsd } from '../ai-scan/ai-money.js';
import { parseScanMode } from '../ai-scan/ai-scan.types.js';
import { resolvePagination, type PaginatedResult } from '../common/pagination.js';
import { resolveDiscoveryLimits, type DiscoveryLimits } from '../discovery/discovery-limits.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { GetScanDto, ListScansDto } from './dto/list-scans.dto.js';
import { ScanControl } from './scan-control.js';
import { readCheckpoint } from './scan-orchestration.js';
import { ACTIVE_SCAN_STATUSES } from './scan-progress.js';
import { estimateRemainingSeconds, historyFromCompletedScans } from './scan-remaining-time.js';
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

  async findOne(id: string, view: 'status'): Promise<ScanSummary>;
  async findOne(id: string, view?: 'full'): Promise<ScanDetails>;
  async findOne(id: string, view: 'full' | 'status' = 'full'): Promise<ScanDetails | ScanSummary> {
    if (view === 'status') {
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
      return this.withRemainingEstimate(
        this.toSummary(scan, {
          applicationUrl: scan.targetApplication.baseUrl,
          problemCount: await this.countProblems(scan.id, scan.configSnapshot, scan.standardScanId),
          aiUsage: scan.aiUsage,
        }),
        scan,
      );
    }

    return this.readScanDetails(id);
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

  private async readScanDetails(id: string): Promise<ScanDetails> {
    const details = await this.readScanSummaryDetails(id);
    const [routes, elements, testResults] = await Promise.all([
      this.prisma.discoveredRoute.findMany({
        where: { scanId: details.sourceScanId },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.discoveredElement.findMany({
        where: { scanId: details.sourceScanId },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.testResult.findMany({
        where: { scanId: details.sourceScanId },
        orderBy: { createdAt: 'asc' },
      }),
    ]);

    return {
      ...details.summary,
      limits: details.limits,
      routes: routes.map((route) => ({
        id: route.id,
        url: route.url,
        httpStatus: route.httpStatus,
        title: route.title,
        discoverySource: route.discoverySource,
      })),
      elements: elements.map((element) => ({
        id: element.id,
        routeId: element.routeId,
        role: element.role,
        name: element.name,
        selectorHint: element.selectorHint,
        isInteractive: element.isInteractive,
      })),
      testResults: testResults.map((result) => ({
        id: result.id,
        checkId: result.checkId,
        target: result.target,
        outcome: result.outcome,
      })),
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
        this.toSummary(scan, { aiUsage: scan.aiUsage }),
        scan,
      ),
      limits: readScanLimits(scan.configSnapshot),
      sourceScanId,
    };
  }

  private toSummary(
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
      restoredAt?: Date | null;
      configSnapshot?: string;
      standardScanId?: string | null;
    },
    extra?: {
      applicationUrl?: string;
      problemCount?: number;
      aiUsage?: ScanSummary['aiUsage'] extends infer T ? T : never;
    },
  ): ScanSummary {
    const usage = extra?.aiUsage;
    const checkpoint = readCheckpoint(scan.configSnapshot ?? '');
    return {
      id: scan.id,
      applicationId: scan.targetApplicationId,
      ...(extra?.applicationUrl ? { applicationUrl: extra.applicationUrl } : {}),
      ...(extra?.problemCount !== undefined ? { problemCount: extra.problemCount } : {}),
      status: scan.status,
      currentStage: scan.currentStage,
      progressPercent: scan.progressPercent,
      failureReason: scan.failureReason,
      startedAt: scan.startedAt,
      finishedAt: scan.finishedAt,
      createdAt: scan.createdAt,
      updatedAt: scan.updatedAt,
      restoredAt: scan.restoredAt ?? null,
      mode: parseScanMode(scan.configSnapshot ?? ''),
      standardScanId: scan.standardScanId ?? checkpoint.standardScanId,
      reusedStandardScan: checkpoint.reusedStandardScan,
      retryable: scan.status === 'failed',
      estimatedRemainingSeconds: null,
      aiUsage:
        usage == null
          ? null
          : {
              model: usage.model,
              inputTokens: usage.inputTokens,
              outputTokens: usage.outputTokens,
              estimatedCostUsd: microsToUsd(usage.estimatedCostUsd),
              callCount: usage.callCount,
              budgetUsd: microsToUsd(usage.budgetUsd),
              pagesExplored: usage.pagesExplored,
              testsExecuted: usage.testsExecuted,
              findingsDiscovered: usage.findingsDiscovered,
              currentActivity: usage.currentActivity,
              stoppedReason: usage.stoppedReason,
            },
    };
  }

  private async withRemainingEstimate(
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
    if (scan.status !== 'running' && scan.status !== 'paused') {
      return { ...summary, estimatedRemainingSeconds: null };
    }

    const completed = await this.prisma.scan.findMany({
      where: {
        deletedAt: null,
        status: 'completed',
        startedAt: { not: null },
        finishedAt: { not: null },
        id: { not: scan.id },
      },
      select: {
        targetApplicationId: true,
        startedAt: true,
        finishedAt: true,
        configSnapshot: true,
      },
      orderBy: { finishedAt: 'desc' },
      take: 50,
    });

    const pausedMs =
      this.scanControl.activeScanId() === scan.id ? this.scanControl.pausedDurationMs() : 0;

    return {
      ...summary,
      estimatedRemainingSeconds: estimateRemainingSeconds({
        status: scan.status,
        progressPercent: scan.progressPercent,
        startedAt: scan.startedAt,
        pausedMs,
        applicationId: scan.targetApplicationId,
        mode: parseScanMode(scan.configSnapshot ?? ''),
        history: historyFromCompletedScans(completed),
      }),
    };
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
    const problemCounts = await this.countProblemsForScans(scans);
    return scans.map((scan) =>
      this.toSummary(scan, {
        applicationUrl: scan.targetApplication.baseUrl,
        problemCount: problemCounts.get(scan.id) ?? 0,
        aiUsage: null,
      }),
    );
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

  private async countProblems(
    scanId: string,
    configSnapshot: string,
    standardScanId: string | null = null,
  ): Promise<number> {
    const counts = await this.countProblemsForScans([
      { id: scanId, standardScanId, configSnapshot },
    ]);
    return counts.get(scanId) ?? 0;
  }
}
