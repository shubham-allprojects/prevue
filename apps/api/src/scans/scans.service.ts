import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ApplicationsService } from '../applications/applications.service.js';
import {
  normalizeAndValidateTargetUrl,
  TargetUrlValidationError,
} from '../applications/target-url.js';
import {
  DiscoveryCancelledError,
  DiscoveryTimeoutError,
} from '../discovery/discovery-crawler.js';
import { resolveDiscoveryLimits, type DiscoveryLimits } from '../discovery/discovery-limits.js';
import { DiscoveryService } from '../discovery/discovery.service.js';
import {
  BrowserTestingCancelledError,
  BrowserTestingTimeoutError,
} from '../browser-testing/browser-testing.errors.js';
import { BrowserTestingService } from '../browser-testing/browser-testing.service.js';
import {
  ApiTestingCancelledError,
  ApiTestingTimeoutError,
} from '../api-testing/api-testing.errors.js';
import { ApiTestingService } from '../api-testing/api-testing.service.js';
import {
  CrossLayerCancelledError,
  CrossLayerTimeoutError,
} from '../cross-layer/cross-layer.errors.js';
import { CrossLayerService } from '../cross-layer/cross-layer.service.js';
import {
  AccessibilityCancelledError,
  AccessibilityTimeoutError,
} from '../accessibility/accessibility.errors.js';
import { AccessibilityTestingService } from '../accessibility/accessibility.service.js';
import { FindingsCancelledError, FindingsTimeoutError } from '../findings/findings.errors.js';
import { FindingsService } from '../findings/findings.service.js';
import {
  PerformanceCancelledError,
  PerformanceTimeoutError,
} from '../performance/performance.errors.js';
import { PerformanceTestingService } from '../performance/performance.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  RegressionCancelledError,
  RegressionTimeoutError,
} from '../regression/regression.errors.js';
import { RegressionTestingService } from '../regression/regression.service.js';
import { ReportsService } from '../reports/reports.service.js';
import { SecurityCancelledError, SecurityTimeoutError } from '../security/security.errors.js';
import { SecurityTestingService } from '../security/security.service.js';
import { paginateItems, wantsPagination } from '../common/pagination.js';
import { CreateScanDto } from './dto/create-scan.dto.js';
import type { ListScansDto } from './dto/list-scans.dto.js';
import { ScanCancelledSignal, ScanControl } from './scan-control.js';
import {
  ACTIVE_SCAN_STATUSES,
  isActiveScanStatus,
  isTerminalScanStatus,
  nextProgressPercent,
  stageProgress,
} from './scan-progress.js';

export type ScanSummary = {
  id: string;
  applicationId: string;
  applicationUrl?: string;
  problemCount?: number;
  status: string;
  currentStage: string | null;
  progressPercent: number;
  failureReason: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type PaginatedScans = {
  items: ScanSummary[];
  page: number;
  limit: number;
  total: number;
  hasActiveScan: boolean;
};

export type ScanDetails = ScanSummary & {
  limits: DiscoveryLimits;
  routes: Array<{
    id: string;
    url: string;
    httpStatus: number | null;
    title: string | null;
    discoverySource: string;
  }>;
  elements: Array<{
    id: string;
    routeId: string | null;
    role: string | null;
    name: string | null;
    selectorHint: string | null;
    isInteractive: boolean;
  }>;
  testResults: Array<{
    id: string;
    checkId: string;
    target: string;
    outcome: string;
  }>;
};

const PAUSE_WAIT_MS = 60000;

@Injectable()
export class ScansService implements OnModuleInit, OnModuleDestroy {
  private lifecycleLock: Promise<void> = Promise.resolve();
  private execution: Promise<void> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly applicationsService: ApplicationsService,
    private readonly discoveryService: DiscoveryService,
    private readonly browserTestingService: BrowserTestingService,
    private readonly accessibilityTestingService: AccessibilityTestingService,
    private readonly performanceTestingService: PerformanceTestingService,
    private readonly apiTestingService: ApiTestingService,
    private readonly crossLayerService: CrossLayerService,
    private readonly findingsService: FindingsService,
    private readonly regressionTestingService: RegressionTestingService,
    private readonly securityTestingService: SecurityTestingService,
    private readonly reportsService: ReportsService,
    private readonly scanControl: ScanControl,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.recoverInterruptedScans(
      'Scan was interrupted by a process restart.',
    );
  }

  async onModuleDestroy(): Promise<void> {
    const activeScanId = this.scanControl.activeScanId();
    if (activeScanId !== null) {
      this.scanControl.requestCancel(activeScanId);
      await this.releaseResources().catch(() => undefined);
      await this.recoverInterruptedScans(
        'Scan was interrupted because the API process stopped.',
      );
    } else {
      await this.releaseResources().catch(() => undefined);
    }
  }

  isBrowserOpen(): boolean {
    return (
      this.discoveryService.isBrowserOpen() ||
      this.browserTestingService.isBrowserOpen() ||
      this.accessibilityTestingService.isBrowserOpen() ||
      this.performanceTestingService.isBrowserOpen()
    );
  }

  async create(dto: CreateScanDto): Promise<ScanDetails> {
    const application = await this.applicationsService.findOne(dto.applicationId);
    const startUrl = await this.validateStartUrl(application.baseUrl);
    await this.assertParentScan(dto.parentScanId, application.id);

    const limits = resolveDiscoveryLimits({
      maxPages: dto.maxPages,
      maxDepth: dto.maxDepth,
      navigationTimeoutMs: dto.navigationTimeoutMs,
      executionTimeoutMs: dto.executionTimeoutMs,
    });

    const scan = await this.withLifecycleLock(async () => {
      const created = await this.prisma.$transaction(async (tx) => {
        const anyActive = await tx.scan.findFirst({
          where: { status: { in: [...ACTIVE_SCAN_STATUSES] }, deletedAt: null },
        });
        if (anyActive !== null || this.scanControl.activeScanId() !== null) {
          throw new ConflictException('A scan is already queued, running, or paused.');
        }
        return tx.scan.create({
          data: {
            targetApplicationId: application.id,
            parentScanId: dto.parentScanId,
            status: 'queued',
            currentStage: 'queued',
            progressPercent: 0,
            configSnapshot: JSON.stringify({
              kind: 'scan',
              stage: 'discovery',
              openApiUrl: dto.openApiUrl,
              apiBaseUrl: application.apiBaseUrl,
              baseUrl: startUrl,
              ...limits,
            }),
          },
        });
      });
      this.scanControl.bind(created.id);
      return created;
    });

    this.execution = this.execute(scan.id, startUrl, limits, {
      baseUrl: startUrl,
      apiBaseUrl: application.apiBaseUrl,
      openApiUrl: dto.openApiUrl,
    }).finally(() => {
      this.execution = null;
    });
    return this.findOne(scan.id);
  }

  async findAll(query: ListScansDto = {}): Promise<ScanSummary[] | PaginatedScans> {
    const scans = await this.prisma.scan.findMany({
      where: {
        deletedAt: null,
        ...(query.applicationId ? { targetApplicationId: query.applicationId } : {}),
      },
      orderBy: { createdAt: 'desc' },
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
        targetApplication: { select: { baseUrl: true } },
        _count: { select: { findings: true } },
      },
    });
    const items = scans.map((scan) =>
      this.toSummary(scan, {
        applicationUrl: scan.targetApplication.baseUrl,
        problemCount: scan._count.findings,
      }),
    );
    if (!wantsPagination(query)) {
      return items;
    }
    const paged = paginateItems(items, query);
    if (Array.isArray(paged)) {
      return paged;
    }
    return {
      ...paged,
      hasActiveScan: items.some((scan) => isActiveScanStatus(scan.status))
        ? true
        : (await this.prisma.scan.findFirst({
            where: {
              deletedAt: null,
              status: { in: [...ACTIVE_SCAN_STATUSES] },
              ...(query.applicationId ? { targetApplicationId: query.applicationId } : {}),
            },
            select: { id: true },
          })) !== null,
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
          deletedAt: true,
          targetApplication: { select: { baseUrl: true } },
          _count: { select: { findings: true } },
        },
      });
      if (scan === null || scan.deletedAt !== null) {
        throw new NotFoundException(`Scan ${id} was not found.`);
      }
      return this.toSummary(scan, {
        applicationUrl: scan.targetApplication.baseUrl,
        problemCount: scan._count.findings,
      });
    }

    const scan = await this.prisma.scan.findUnique({
      where: { id },
      include: {
        discoveredRoutes: { orderBy: { createdAt: 'asc' } },
        discoveredElements: { orderBy: { createdAt: 'asc' } },
        testResults: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (scan === null || scan.deletedAt !== null) {
      throw new NotFoundException(`Scan ${id} was not found.`);
    }

    return {
      ...this.toSummary(scan),
      limits: this.readLimits(scan.configSnapshot),
      routes: scan.discoveredRoutes.map((route) => ({
        id: route.id,
        url: route.url,
        httpStatus: route.httpStatus,
        title: route.title,
        discoverySource: route.discoverySource,
      })),
      elements: scan.discoveredElements.map((element) => ({
        id: element.id,
        routeId: element.routeId,
        role: element.role,
        name: element.name,
        selectorHint: element.selectorHint,
        isInteractive: element.isInteractive,
      })),
      testResults: scan.testResults.map((result) => ({
        id: result.id,
        checkId: result.checkId,
        target: result.target,
        outcome: result.outcome,
      })),
    };
  }

  async pause(id: string): Promise<ScanDetails> {
    const scan = await this.requireScan(id);
    if (scan.status === 'paused') {
      return this.findOne(id);
    }
    if (scan.status !== 'queued' && scan.status !== 'running') {
      throw new ConflictException('Only a queued or running scan can be paused.');
    }
    if (this.scanControl.activeScanId() !== id) {
      throw new ConflictException('This scan is not the active execution and cannot be paused.');
    }

    this.scanControl.requestPause(id);
    const paused = await this.waitForStatus(id, ['paused', 'cancelled', 'completed', 'failed']);
    if (paused.status === 'paused') {
      return paused;
    }
    throw new ConflictException(
      paused.status === 'running' || paused.status === 'queued'
        ? 'The scan did not reach a safe pause checkpoint in time.'
        : `A ${paused.status} scan cannot be paused.`,
    );
  }

  async resume(id: string): Promise<ScanDetails> {
    const scan = await this.requireScan(id);
    if (scan.status !== 'paused') {
      if (
        (scan.status === 'running' || scan.status === 'queued') &&
        this.scanControl.activeScanId() === id &&
        this.scanControl.isPauseRequested()
      ) {
        this.scanControl.requestResume(id);
        return this.findOne(id);
      }
      if (scan.status === 'running' || scan.status === 'queued') {
        return this.findOne(id);
      }
      throw new ConflictException('Only a paused scan can be resumed.');
    }
    if (this.scanControl.activeScanId() !== id) {
      throw new ConflictException(
        'This paused scan cannot be resumed because its execution context is no longer available.',
      );
    }

    this.scanControl.requestResume(id);
    const resumed = await this.waitForStatus(id, ['running', 'cancelled', 'completed', 'failed']);
    if (resumed.status === 'running' || isTerminalScanStatus(resumed.status)) {
      return resumed;
    }
    throw new ConflictException('The scan could not be resumed.');
  }

  async cancel(id: string): Promise<ScanDetails> {
    const scan = await this.requireScan(id);
    if (scan.status === 'cancelled') {
      return this.findOne(id);
    }
    if (!isActiveScanStatus(scan.status)) {
      throw new ConflictException('Only a queued, running, or paused scan can be cancelled.');
    }

    const isActiveExecution = this.scanControl.activeScanId() === id;
    if (isActiveExecution) {
      this.scanControl.requestCancel(id);
      await this.releaseResources();
    }
    await this.finish(id, 'cancelled', 'Scan was cancelled.');
    if (isActiveExecution) {
      await this.execution?.catch(() => undefined);
      this.scanControl.release(id);
    }
    return this.findOne(id);
  }

  private async execute(
    scanId: string,
    startUrl: string,
    limits: DiscoveryLimits,
    apiOptions: { baseUrl: string; apiBaseUrl: string | null; openApiUrl?: string },
  ): Promise<void> {
    const started = await this.prisma.scan.updateMany({
      where: { id: scanId, status: 'queued' },
      data: {
        status: 'running',
        currentStage: 'discovery',
        progressPercent: 5,
        startedAt: new Date(),
      },
    });
    if (started.count === 0) {
      this.scanControl.release(scanId);
      return;
    }

    this.discoveryService.resetCancellation();

    try {
      await this.scanControl.checkpoint(scanId);
      await this.discoveryService.execute(scanId, startUrl, limits, async () => {
        await this.updateDiscoveryProgress(scanId, limits.maxPages);
      });
      await this.advanceStage(scanId, 'browser', 50);
      await this.browserTestingService.execute(
        scanId,
        new URL(startUrl).origin,
        limits,
        async (completed, total) => {
          await this.updateStageProgress(scanId, 'browser', 50, 80, completed, total);
        },
      );
      await this.advanceStage(scanId, 'accessibility', 80);
      await this.accessibilityTestingService.execute(
        scanId,
        new URL(startUrl).origin,
        limits,
        async (completed, total) => {
          await this.updateStageProgress(scanId, 'accessibility', 80, 85, completed, total);
        },
      );
      await this.advanceStage(scanId, 'performance', 85);
      await this.performanceTestingService.execute(
        scanId,
        new URL(startUrl).origin,
        limits,
        async (completed, total) => {
          await this.updateStageProgress(scanId, 'performance', 85, 88, completed, total);
        },
      );
      await this.advanceStage(scanId, 'api', 88);
      await this.apiTestingService.execute(
        scanId,
        {
          ...apiOptions,
          executionTimeoutMs: limits.executionTimeoutMs,
        },
        async (completed, total) => {
          await this.updateStageProgress(scanId, 'api', 88, 90, completed, total);
        },
      );
      await this.advanceStage(scanId, 'cross_layer', 90);
      await this.crossLayerService.execute(
        scanId,
        limits.executionTimeoutMs,
        async (completed, total) => {
          await this.updateStageProgress(scanId, 'cross_layer', 90, 94, completed, total);
        },
      );
      await this.advanceStage(scanId, 'security', 94);
      await this.securityTestingService.execute(scanId, limits, async (completed, total) => {
        await this.updateStageProgress(scanId, 'security', 94, 95, completed, total);
      });
      await this.advanceStage(scanId, 'intelligence', 95);
      await this.findingsService.execute(
        scanId,
        limits.executionTimeoutMs,
        async (completed, total) => {
          await this.updateStageProgress(scanId, 'intelligence', 95, 97, completed, total);
        },
      );
      await this.advanceStage(scanId, 'regression', 98);
      await this.regressionTestingService.execute(
        scanId,
        limits.executionTimeoutMs,
        async (completed, total) => {
          await this.updateStageProgress(scanId, 'regression', 98, 99, completed, total);
        },
      );
      await this.finish(scanId, 'completed', null);
    } catch (error) {
      if (this.isCancellationError(error)) {
        await this.finish(scanId, 'cancelled', this.cancellationReason(error));
        return;
      }
      const reason =
        error instanceof DiscoveryTimeoutError ||
        error instanceof BrowserTestingTimeoutError ||
        error instanceof AccessibilityTimeoutError ||
        error instanceof PerformanceTimeoutError ||
        error instanceof ApiTestingTimeoutError ||
        error instanceof CrossLayerTimeoutError ||
        error instanceof FindingsTimeoutError ||
        error instanceof RegressionTimeoutError ||
        error instanceof SecurityTimeoutError
          ? error.message
          : error instanceof Error
            ? error.message
            : 'Scan execution failed.';
      await this.finish(scanId, 'failed', reason);
    } finally {
      await this.releaseResources();
      this.scanControl.release(scanId);
    }
  }

  private async updateDiscoveryProgress(scanId: string, maxPages: number): Promise<void> {
    const routeCount = await this.prisma.discoveredRoute.count({ where: { scanId } });
    await this.updateStageProgress(scanId, 'discovery', 5, 49, routeCount, maxPages);
  }

  private async advanceStage(scanId: string, stage: string, progressPercent: number): Promise<void> {
    await this.scanControl.checkpoint(scanId);
    await this.persistProgress(scanId, stage, progressPercent);
  }

  private async updateStageProgress(
    scanId: string,
    stage: string,
    start: number,
    end: number,
    completed: number,
    total: number,
  ): Promise<void> {
    await this.persistProgress(scanId, stage, stageProgress(start, end, completed, total));
    await this.scanControl.checkpoint(scanId);
  }

  private async persistProgress(
    scanId: string,
    stage: string,
    proposedPercent: number,
  ): Promise<void> {
    const current = await this.prisma.scan.findUnique({ where: { id: scanId } });
    if (current === null || current.status !== 'running') {
      return;
    }

    await this.prisma.scan.updateMany({
      where: { id: scanId, status: 'running' },
      data: {
        currentStage: stage,
        progressPercent: nextProgressPercent(current.progressPercent, proposedPercent),
      },
    });
  }

  private async finish(
    scanId: string,
    status: 'completed' | 'failed' | 'cancelled',
    failureReason: string | null,
  ): Promise<void> {
    const current = await this.prisma.scan.findUnique({ where: { id: scanId } });
    if (current === null || isTerminalScanStatus(current.status)) {
      return;
    }

    await this.prisma.scan.updateMany({
      where: { id: scanId, status: { in: [...ACTIVE_SCAN_STATUSES] } },
      data: {
        status,
        currentStage: status,
        progressPercent: status === 'completed' ? 100 : current.progressPercent,
        failureReason,
        finishedAt: new Date(),
      },
    });
    await this.reportsService.generateAndStore(scanId).catch(() => undefined);
  }

  private async recoverInterruptedScans(reason: string): Promise<void> {
    const interrupted = await this.prisma.scan.findMany({
      where: { status: { in: [...ACTIVE_SCAN_STATUSES] }, deletedAt: null },
      select: { id: true },
    });
    if (interrupted.length === 0) {
      return;
    }

    await this.prisma.scan.updateMany({
      where: {
        id: { in: interrupted.map((scan) => scan.id) },
        status: { in: [...ACTIVE_SCAN_STATUSES] },
      },
      data: {
        status: 'failed',
        currentStage: 'failed',
        failureReason: reason,
        finishedAt: new Date(),
      },
    });

    for (const scan of interrupted) {
      await this.reportsService.generateAndStore(scan.id).catch(() => undefined);
    }
  }

  private async releaseResources(): Promise<void> {
    await this.discoveryService.cancel().catch(() => undefined);
    await this.browserTestingService.cancel().catch(() => undefined);
    await this.accessibilityTestingService.cancel().catch(() => undefined);
    await this.performanceTestingService.cancel().catch(() => undefined);
    try {
      this.apiTestingService.cancel();
      this.crossLayerService.cancel();
      this.findingsService.cancel();
      this.regressionTestingService.cancel();
      this.securityTestingService.cancel();
    } catch {
      // Cleanup must not hide the original scan outcome.
    }
  }

  private async waitForStatus(id: string, statuses: string[]): Promise<ScanDetails> {
    const deadline = Date.now() + PAUSE_WAIT_MS;
    while (Date.now() < deadline) {
      const scan = await this.findOne(id);
      if (statuses.includes(scan.status)) {
        return scan;
      }
      await delay(50);
    }
    return this.findOne(id);
  }

  private async requireScan(id: string) {
    const scan = await this.prisma.scan.findUnique({ where: { id } });
    if (scan === null || scan.deletedAt !== null) {
      throw new NotFoundException(`Scan ${id} was not found.`);
    }
    return scan;
  }

  private async validateStartUrl(baseUrl: string): Promise<string> {
    try {
      return await normalizeAndValidateTargetUrl(baseUrl);
    } catch (error) {
      if (error instanceof TargetUrlValidationError) {
        throw new BadRequestException(`baseUrl: ${error.message}`);
      }
      throw error;
    }
  }

  private async assertParentScan(parentScanId: string | undefined, applicationId: string): Promise<void> {
    if (parentScanId === undefined) {
      return;
    }
    const parent = await this.prisma.scan.findUnique({ where: { id: parentScanId } });
    if (parent === null || parent.deletedAt !== null) {
      throw new NotFoundException(`Scan ${parentScanId} was not found.`);
    }
    if (parent.targetApplicationId !== applicationId) {
      throw new BadRequestException('parentScanId must belong to the same application.');
    }
    if (parent.status !== 'completed') {
      throw new BadRequestException('parentScanId must reference a completed scan.');
    }
  }

  private async withLifecycleLock<T>(work: () => Promise<T>): Promise<T> {
    let release: () => void = () => undefined;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const previous = this.lifecycleLock;
    this.lifecycleLock = previous.then(() => next);
    await previous;
    try {
      return await work();
    } finally {
      release();
    }
  }

  private isCancellationError(error: unknown): boolean {
    return (
      error instanceof ScanCancelledSignal ||
      error instanceof DiscoveryCancelledError ||
      error instanceof BrowserTestingCancelledError ||
      error instanceof AccessibilityCancelledError ||
      error instanceof PerformanceCancelledError ||
      error instanceof ApiTestingCancelledError ||
      error instanceof CrossLayerCancelledError ||
      error instanceof FindingsCancelledError ||
      error instanceof RegressionCancelledError ||
      error instanceof SecurityCancelledError ||
      (error instanceof Error && error.message === 'Browser session was cancelled.')
    );
  }

  private cancellationReason(error: unknown): string {
    if (error instanceof ScanCancelledSignal) {
      return 'Scan was cancelled.';
    }
    return error instanceof Error ? error.message : 'Scan was cancelled.';
  }

  private toSummary(scan: {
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
  }, extra?: { applicationUrl?: string; problemCount?: number }): ScanSummary {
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
    };
  }

  private readLimits(configSnapshot: string): DiscoveryLimits {
    try {
      const parsed = JSON.parse(configSnapshot) as Partial<DiscoveryLimits>;
      return resolveDiscoveryLimits(parsed);
    } catch {
      return resolveDiscoveryLimits();
    }
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
