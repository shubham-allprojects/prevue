import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApplicationsService } from '../applications/applications.service.js';
import {
  normalizeAndValidateTargetUrl,
  TargetUrlValidationError,
} from '../applications/target-url.js';
import { DiscoveryCancelledError } from '../discovery/discovery-crawler.js';
import { resolveDiscoveryLimits, type DiscoveryLimits } from '../discovery/discovery-limits.js';
import { InstanceLock } from '../database/instance-lock.js';
import { DiscoveryService } from '../discovery/discovery.service.js';
import { BrowserTestingCancelledError } from '../browser-testing/browser-testing.errors.js';
import { BrowserTestingService } from '../browser-testing/browser-testing.service.js';
import { ApiTestingCancelledError } from '../api-testing/api-testing.errors.js';
import { ApiTestingService } from '../api-testing/api-testing.service.js';
import { CrossLayerCancelledError } from '../cross-layer/cross-layer.errors.js';
import { CrossLayerService } from '../cross-layer/cross-layer.service.js';
import { AccessibilityCancelledError } from '../accessibility/accessibility.errors.js';
import { AccessibilityTestingService } from '../accessibility/accessibility.service.js';
import { FindingsCancelledError } from '../findings/findings.errors.js';
import { FindingsService } from '../findings/findings.service.js';
import { PerformanceCancelledError } from '../performance/performance.errors.js';
import { PerformanceTestingService } from '../performance/performance.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RegressionCancelledError } from '../regression/regression.errors.js';
import { RegressionTestingService } from '../regression/regression.service.js';
import { ReportsService } from '../reports/reports.service.js';
import { SecurityCancelledError } from '../security/security.errors.js';
import { SecurityTestingService } from '../security/security.service.js';
import { AiScanCancelledError, notConfiguredHttpError } from '../ai-scan/ai-scan.errors.js';
import { AiScanService } from '../ai-scan/ai-scan.service.js';
import { parseScanMode, type ScanMode } from '../ai-scan/ai-scan.types.js';
import { isOpenAiConfigured } from '../openai/openai-config.js';
import {
  readCheckpoint,
  selectReusableStandardScan,
  stageCompleted,
  writeCheckpoint,
} from './scan-orchestration.js';
import { classifyRetryableFailure, maxAutomaticRetries, retryDelayMs } from './scan-retry.js';
import { AiScanError } from '../ai-scan/ai-scan.errors.js';
import { resolvePagination, wantsPagination } from '../common/pagination.js';
import { compareScansByHistoryDesc } from './scan-retention.js';
import { CreateScanDto } from './dto/create-scan.dto.js';
import type { ListScansDto } from './dto/list-scans.dto.js';
import { ScanCancelledSignal, ScanControl } from './scan-control.js';
import { describeFailure, failureReason } from './scan-failure.js';
import {
  ACTIVE_SCAN_STATUSES,
  isActiveScanStatus,
  isTerminalScanStatus,
  nextProgressPercent,
  stageProgress,
} from './scan-progress.js';
import {
  estimateRemainingSeconds,
  historyFromCompletedScans,
} from './scan-remaining-time.js';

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
  restoredAt?: Date | null;
  mode?: ScanMode;
  standardScanId?: string | null;
  reusedStandardScan?: boolean;
  retryable?: boolean;
  estimatedRemainingSeconds?: number | null;
  aiUsage?: {
    model: string;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
    callCount: number;
    budgetUsd: number;
    pagesExplored: number;
    testsExecuted: number;
    findingsDiscovered: number;
    currentActivity: string | null;
    stoppedReason: string | null;
  } | null;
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

const INTERRUPTED_REASON = 'Scan was interrupted because the API process stopped.';
const PAUSE_WAIT_MS = 60000;
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 15000;
const DATABASE_ATTEMPTS = 3;
const DATABASE_RETRY_MS = 500;
const UNSAVED_RETRY_MS = 5000;

type ScanOutcome = { status: 'completed' | 'failed' | 'cancelled'; reason: string | null };

type ExecutionOptions = {
  baseUrl: string;
  apiBaseUrl: string | null;
  openApiUrl?: string;
  mode: ScanMode;
};

@Injectable()
export class ScansService implements OnModuleDestroy {
  private readonly logger = new Logger(ScansService.name);
  // Outcomes the database refused to save. They are retried until they succeed.
  private readonly unsaved = new Map<string, ScanOutcome>();
  private unsavedTimer: NodeJS.Timeout | null = null;
  private lifecycleLock: Promise<void> = Promise.resolve();
  private shuttingDown = false;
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
    private readonly aiScanService: AiScanService,
    private readonly instanceLock: InstanceLock,
  ) {}

  // Called once this process owns the data folder and the port. Never throws, so the API stays available.
  async startRecovery(): Promise<void> {
    for (let attempt = 1; !this.shuttingDown; attempt += 1) {
      try {
        await this.withLifecycleLock(() => this.recoverInterruptedScans());
        return;
      } catch (error) {
        this.logger.error(`Scan recovery attempt ${attempt} failed. ${describeFailure(error)}`);
        if (attempt >= DATABASE_ATTEMPTS) {
          this.logger.error('Interrupted scans were left unchanged. Restart Prevue to recover them.');
          return;
        }
        await delay(DATABASE_RETRY_MS * attempt);
      }
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.shuttingDown = true;
    this.scanControl.requestShutdown();
    if (this.unsavedTimer !== null) {
      clearTimeout(this.unsavedTimer);
      this.unsavedTimer = null;
    }

    if (await finishesWithin(this.stopWork(), readShutdownTimeoutMs())) {
      return;
    }
    this.logger.error('A scan did not stop in time. It stays interrupted and resumes at the next start.');
    this.instanceLock.holdUntilExit();
    // The worker may still be writing its checkpoint, so only the reason is updated here.
    await this.prisma.scan
      .updateMany({
        where: { status: { in: [...ACTIVE_SCAN_STATUSES] }, deletedAt: null },
        data: { failureReason: INTERRUPTED_REASON },
      })
      .catch((error: unknown) => {
        this.logger.error(`Could not record the interrupted scan. ${describeFailure(error)}`);
      });
  }

  private async stopWork(): Promise<void> {
    // A scan that is just being created is bound and started before this lock is free.
    await this.withLifecycleLock(async () => undefined);
    await this.releaseResources();
    await this.execution;
    await this.saveOutstandingOutcomes();
  }

  isBrowserOpen(): boolean {
    return (
      this.discoveryService.isBrowserOpen() ||
      this.browserTestingService.isBrowserOpen() ||
      this.accessibilityTestingService.isBrowserOpen() ||
      this.performanceTestingService.isBrowserOpen() ||
      this.aiScanService.isBrowserOpen()
    );
  }

  async create(dto: CreateScanDto): Promise<ScanDetails> {
    const application = await this.applicationsService.findOne(dto.applicationId);
    const startUrl = await this.validateStartUrl(application.baseUrl);
    await this.assertParentScan(dto.parentScanId, application.id);
    const mode: ScanMode = dto.mode === 'ai_advanced' ? 'ai_advanced' : 'standard';
    if (mode === 'ai_advanced' && process.env.AI_SCAN_SCRIPTED !== '1' && !isOpenAiConfigured()) {
      throw notConfiguredHttpError();
    }

    const limits = resolveDiscoveryLimits({
      maxPages: dto.maxPages,
      maxDepth: dto.maxDepth,
      navigationTimeoutMs: dto.navigationTimeoutMs,
      executionTimeoutMs:
        dto.executionTimeoutMs ?? (mode === 'ai_advanced' ? 300000 : undefined),
    });

    const reusableStandard =
      mode === 'ai_advanced' ? await this.findReusableStandardScan(application.id, startUrl) : null;

    const scan = await this.withLifecycleLock(async () => {
      this.assertAcceptingScans();
      await this.saveOutstandingOutcomes();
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
            standardScanId: reusableStandard?.id ?? null,
            status: 'queued',
            currentStage: 'queued',
            progressPercent: 0,
            configSnapshot: JSON.stringify({
              kind: 'scan',
              mode,
              stage: 'discovery',
              openApiUrl: dto.openApiUrl,
              apiBaseUrl: application.apiBaseUrl,
              baseUrl: startUrl,
              completedStages: [],
              lastCheckpoint: null,
              retryCount: 0,
              reusedStandardScan: reusableStandard !== null,
              standardScanId: reusableStandard?.id ?? null,
              ...limits,
            }),
          },
        });
      });
      this.startExecution(created.id, startUrl, limits, {
        baseUrl: startUrl,
        apiBaseUrl: application.apiBaseUrl,
        openApiUrl: dto.openApiUrl,
        mode,
      });
      return created;
    });
    return this.findOne(scan.id);
  }

  async findAll(query: ListScansDto = {}): Promise<ScanSummary[] | PaginatedScans> {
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

    const visibleScans = (
      await this.prisma.scan.findMany({
        where,
        select,
      })
    ).sort(compareScansByHistoryDesc);

    if (!wantsPagination(query)) {
      return this.toScanSummaries(visibleScans);
    }

    const { page, limit, skip } = resolvePagination(query);
    const scans = visibleScans.slice(skip, skip + limit);
    const activeScan = visibleScans.find((scan) =>
      (ACTIVE_SCAN_STATUSES as readonly string[]).includes(scan.status),
    );

    return {
      items: await this.toScanSummaries(scans),
      page,
      limit,
      total: visibleScans.length,
      hasActiveScan: activeScan !== undefined,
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

    const scan = await this.prisma.scan.findUnique({
      where: { id },
      include: {
        discoveredRoutes: { orderBy: { createdAt: 'asc' } },
        discoveredElements: { orderBy: { createdAt: 'asc' } },
        testResults: { orderBy: { createdAt: 'asc' } },
        aiUsage: true,
      },
    });
    if (scan === null || scan.deletedAt !== null) {
      throw new NotFoundException(`Scan ${id} was not found.`);
    }

    const source =
      scan.standardScanId === null
        ? scan
        : ((await this.prisma.scan.findUnique({
            where: { id: scan.standardScanId },
            include: {
              discoveredRoutes: { orderBy: { createdAt: 'asc' } },
              discoveredElements: { orderBy: { createdAt: 'asc' } },
              testResults: { orderBy: { createdAt: 'asc' } },
            },
          })) ?? scan);

    return {
      ...(await this.withRemainingEstimate(this.toSummary(scan, { aiUsage: scan.aiUsage }), scan)),
      limits: this.readLimits(scan.configSnapshot),
      routes: source.discoveredRoutes.map((route) => ({
        id: route.id,
        url: route.url,
        httpStatus: route.httpStatus,
        title: route.title,
        discoverySource: route.discoverySource,
      })),
      elements: source.discoveredElements.map((element) => ({
        id: element.id,
        routeId: element.routeId,
        role: element.role,
        name: element.name,
        selectorHint: element.selectorHint,
        isInteractive: element.isInteractive,
      })),
      testResults: source.testResults.map((result) => ({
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
    if (paused.status === 'running' || paused.status === 'queued') {
      this.scanControl.requestResume(id);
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
      await this.execution?.catch(() => undefined);
    }
    try {
      await this.recordOutcome(id, { status: 'cancelled', reason: 'Scan was cancelled.' });
    } finally {
      if (isActiveExecution) {
        this.scanControl.release(id);
      }
    }
    return this.findOne(id);
  }

  async retry(id: string): Promise<ScanDetails> {
    const scan = await this.requireScan(id);
    if (scan.status !== 'failed') {
      throw new ConflictException('Only a failed scan can be retried.');
    }

    const application = await this.applicationsService.findOne(scan.targetApplicationId);
    const startUrl = await this.validateStartUrl(application.baseUrl);
    const limits = this.readLimits(scan.configSnapshot);
    const mode = parseScanMode(scan.configSnapshot);
    let openApiUrl: string | undefined;
    try {
      const parsed = JSON.parse(scan.configSnapshot) as { openApiUrl?: string };
      openApiUrl = parsed.openApiUrl;
    } catch {
      openApiUrl = undefined;
    }

    await this.withLifecycleLock(async () => {
      this.assertAcceptingScans();
      await this.saveOutstandingOutcomes();
      const anyActive = await this.prisma.scan.findFirst({
        where: { status: { in: [...ACTIVE_SCAN_STATUSES] }, deletedAt: null },
      });
      if (anyActive !== null || this.scanControl.activeScanId() !== null) {
        throw new ConflictException('A scan is already queued, running, or paused.');
      }
      await this.prisma.scan.update({
        where: { id },
        data: {
          status: 'queued',
          currentStage: scan.currentStage === 'failed' ? 'queued' : scan.currentStage,
          failureReason: null,
          finishedAt: null,
          configSnapshot: writeCheckpoint(scan.configSnapshot, { retryCount: 0 }),
        },
      });
      this.startExecution(id, startUrl, limits, {
        baseUrl: startUrl,
        apiBaseUrl: application.apiBaseUrl,
        openApiUrl,
        mode,
      });
    });
    return this.findOne(id);
  }

  private assertAcceptingScans(): void {
    if (this.shuttingDown) {
      throw new ServiceUnavailableException('Prevue is shutting down.');
    }
  }

  // The scan runs in the background, so nothing it throws may escape as an unhandled rejection.
  private startExecution(
    scanId: string,
    startUrl: string,
    limits: DiscoveryLimits,
    options: ExecutionOptions,
  ): void {
    this.scanControl.bind(scanId);
    this.execution = this.execute(scanId, startUrl, limits, options)
      .catch((error: unknown) => {
        this.logger.error(`Scan ${scanId} ended unexpectedly. ${describeFailure(error)}`);
      })
      .finally(() => {
        this.execution = null;
      });
  }

  private async execute(
    scanId: string,
    startUrl: string,
    limits: DiscoveryLimits,
    apiOptions: ExecutionOptions,
  ): Promise<void> {
    try {
      const current = await this.prisma.scan.findUnique({ where: { id: scanId } });
      const started = await this.prisma.scan.updateMany({
        where: { id: scanId, status: 'queued' },
        data: {
          status: 'running',
          currentStage:
            current?.currentStage === 'queued' || current?.currentStage == null ? 'discovery' : current.currentStage,
          progressPercent: current?.progressPercent && current.progressPercent > 0 ? current.progressPercent : 5,
          startedAt: current?.startedAt ?? new Date(),
          failureReason: null,
          finishedAt: null,
        },
      });
      if (started.count === 0) {
        return;
      }

      this.discoveryService.resetCancellation();
      await this.runWithAutomaticRetry(scanId, async () => {
        if (apiOptions.mode === 'standard') {
          await this.runStandardPipeline(scanId, startUrl, limits, apiOptions, scanId, 99);
          await this.finish(scanId, 'completed', null);
          return;
        }

        const standardScanId = await this.ensureStandardResults(scanId, startUrl, limits, apiOptions);
        await this.prisma.scan.update({
          where: { id: scanId },
          data: { standardScanId },
        });
        await this.persistCheckpoint(scanId, {
          standardScanId,
          lastCheckpoint: 'standard_ready',
        });

        const aiSnapshot = (await this.prisma.scan.findUnique({ where: { id: scanId } }))?.configSnapshot ?? '';
        if (!stageCompleted(aiSnapshot, 'ai_explore')) {
          await this.advanceStage(scanId, 'ai_explore', 90, scanId);
          this.aiScanService.resetCancellation();
          try {
            await this.aiScanService.execute(
              scanId,
              startUrl,
              limits.executionTimeoutMs,
              async (completed, total) => {
                await this.updateStageProgress(scanId, 'ai_explore', 90, 99, completed, total);
              },
            );
            await this.markStageComplete(scanId, 'ai_explore');
          } catch (error) {
            if (this.isCancellationError(error)) {
              throw error;
            }
            if (this.isAiQuotaOrPermanentFailure(error)) {
              await this.persistCheckpoint(scanId, { lastCheckpoint: 'ai_explore_stopped' });
              await this.finish(scanId, 'completed', null);
              return;
            }
            throw error;
          }
        }
        await this.finish(scanId, 'completed', null);
      });
    } catch (error) {
      if (this.scanControl.isInterrupted()) {
        await this.persistInterruptedCheckpoint(INTERRUPTED_REASON);
        return;
      }
      if (this.isCancellationError(error)) {
        await this.saveOutcome(scanId, { status: 'cancelled', reason: this.cancellationReason(error) });
        return;
      }
      this.logger.error(`Scan ${scanId} failed. ${describeFailure(error)}`);
      await this.saveOutcome(scanId, { status: 'failed', reason: failureReason(error, 'Scan execution failed.') });
    } finally {
      await this.releaseResources();
      this.scanControl.release(scanId);
    }
  }

  private async runWithAutomaticRetry(scanId: string, work: () => Promise<void>): Promise<void> {
    for (;;) {
      try {
        this.discoveryService.resetCancellation();
        this.aiScanService.resetCancellation();
        await work();
        return;
      } catch (error) {
        if (this.isCancellationError(error) || this.scanControl.isCancelled()) {
          throw error;
        }
        const scan = await this.prisma.scan.findUnique({ where: { id: scanId } });
        const checkpoint = readCheckpoint(scan?.configSnapshot ?? '');
        const classified = classifyRetryableFailure(error);
        if (!classified.retryable || checkpoint.retryCount >= maxAutomaticRetries()) {
          throw error;
        }
        await this.persistCheckpoint(scanId, {
          retryCount: checkpoint.retryCount + 1,
          lastCheckpoint: scan?.currentStage ?? checkpoint.lastCheckpoint,
        });
        await this.releaseResources();
        await this.scanControl.wait(retryDelayMs(checkpoint.retryCount, classified.retryAfterMs));
        if (this.scanControl.isCancelled()) {
          throw error;
        }
      }
    }
  }

  private async updateDiscoveryProgress(scanId: string, maxPages: number): Promise<void> {
    const routeCount = await this.prisma.discoveredRoute.count({ where: { scanId } });
    await this.updateStageProgress(scanId, 'discovery', 5, 49, routeCount, maxPages);
  }

  private async advanceStage(
    scanId: string,
    stage: string,
    progressPercent: number,
    displayScanId = scanId,
  ): Promise<void> {
    await this.scanControl.checkpoint(displayScanId);
    await this.persistProgress(scanId, stage, progressPercent);
    if (displayScanId !== scanId) {
      await this.persistProgress(displayScanId, stage, progressPercent);
    }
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
    await this.reportsService.generateAndStore(scanId).catch((error: unknown) => {
      this.logger.error(`The report for scan ${scanId} could not be stored. ${describeFailure(error)}`);
    });
  }

  // Ends a scan together with the Standard Scan it started, so neither is left active.
  private async recordOutcome(scanId: string, outcome: ScanOutcome): Promise<void> {
    if (outcome.status !== 'completed') {
      await this.finishLinkedStandardScan(scanId, outcome.status, outcome.reason);
    }
    await this.finish(scanId, outcome.status, outcome.reason);
  }

  // Saves the outcome despite short database problems. If it still fails, it is saved later.
  private async saveOutcome(scanId: string, outcome: ScanOutcome): Promise<void> {
    for (let attempt = 1; attempt <= DATABASE_ATTEMPTS; attempt += 1) {
      try {
        await this.recordOutcome(scanId, outcome);
        return;
      } catch (error) {
        this.logger.error(
          `Could not save scan ${scanId} as ${outcome.status}, attempt ${attempt}. ${describeFailure(error)}`,
        );
        await this.scanControl.wait(DATABASE_RETRY_MS * attempt);
      }
    }
    this.unsaved.set(scanId, outcome);
    this.scheduleOutstandingOutcomes();
  }

  private scheduleOutstandingOutcomes(): void {
    if (this.shuttingDown || this.unsavedTimer !== null) {
      return;
    }
    this.unsavedTimer = setTimeout(() => {
      this.unsavedTimer = null;
      void this.saveOutstandingOutcomes();
    }, UNSAVED_RETRY_MS);
    this.unsavedTimer.unref();
  }

  // Never throws. Anything that still cannot be saved is tried again later, or recovered at the next start.
  private async saveOutstandingOutcomes(): Promise<void> {
    for (const [scanId, outcome] of this.unsaved) {
      if (this.scanControl.activeScanId() === scanId) {
        continue;
      }
      try {
        await this.recordOutcome(scanId, outcome);
        this.unsaved.delete(scanId);
        this.logger.log(`Saved scan ${scanId} as ${outcome.status} after an earlier database error.`);
      } catch (error) {
        this.logger.error(`Scan ${scanId} still cannot be saved. ${describeFailure(error)}`);
      }
    }
    if (this.unsaved.size > 0) {
      this.scheduleOutstandingOutcomes();
    }
  }

  private async recoverInterruptedScans(): Promise<void> {
    // A scan this process already runs is not an interrupted one.
    if (this.shuttingDown || this.scanControl.activeScanId() !== null) {
      return;
    }
    const interrupted = await this.prisma.scan.findMany({
      where: { status: { in: [...ACTIVE_SCAN_STATUSES] }, deletedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (interrupted.length === 0) {
      return;
    }

    const nestedIds = new Set(
      interrupted
        .map((scan) => scan.standardScanId)
        .filter((id): id is string => typeof id === 'string'),
    );
    const recoverable = interrupted.filter((scan) => !nestedIds.has(scan.id));
    const primary = recoverable[0] ?? interrupted[0];
    if (primary === undefined) {
      return;
    }

    for (const scan of interrupted) {
      if (scan.id === primary.id) {
        continue;
      }
      if (nestedIds.has(scan.id)) {
        continue;
      }
      await this.finish(scan.id, 'failed', 'Scan was interrupted by a process restart.');
    }

    const claimed = await this.prisma.scan.updateMany({
      where: { id: primary.id, status: { in: [...ACTIVE_SCAN_STATUSES] } },
      data: {
        status: 'queued',
        failureReason: null,
        finishedAt: null,
      },
    });
    if (claimed.count === 0) {
      return;
    }

    try {
      const application = await this.applicationsService.findOne(primary.targetApplicationId);
      const startUrl = await this.validateStartUrl(application.baseUrl);
      const limits = this.readLimits(primary.configSnapshot);
      const mode = parseScanMode(primary.configSnapshot);
      let openApiUrl: string | undefined;
      try {
        openApiUrl = (JSON.parse(primary.configSnapshot) as { openApiUrl?: string }).openApiUrl;
      } catch {
        openApiUrl = undefined;
      }

      if (this.shuttingDown) {
        return;
      }
      this.startExecution(primary.id, startUrl, limits, {
        baseUrl: startUrl,
        apiBaseUrl: application.apiBaseUrl,
        openApiUrl,
        mode,
      });
    } catch (error) {
      this.logger.error(`Scan ${primary.id} could not be recovered. ${describeFailure(error)}`);
      await this.saveOutcome(primary.id, {
        status: 'failed',
        reason: failureReason(error, 'Scan recovery failed after the API restarted.'),
      });
    }
  }

  private async persistInterruptedCheckpoint(reason: string): Promise<void> {
    const interrupted = await this.prisma.scan.findMany({
      where: { status: { in: [...ACTIVE_SCAN_STATUSES] }, deletedAt: null },
    });
    for (const scan of interrupted) {
      await this.persistCheckpoint(scan.id, {
        lastCheckpoint: scan.currentStage,
      });
      await this.prisma.scan.updateMany({
        where: { id: scan.id, status: { in: [...ACTIVE_SCAN_STATUSES] } },
        data: { failureReason: reason },
      });
    }
  }

  private async releaseResources(): Promise<void> {
    await this.discoveryService.cancel().catch(() => undefined);
    await this.browserTestingService.cancel().catch(() => undefined);
    await this.accessibilityTestingService.cancel().catch(() => undefined);
    await this.performanceTestingService.cancel().catch(() => undefined);
    await this.aiScanService.cancel().catch(() => undefined);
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
      this.assertAcceptingScans();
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
      error instanceof AiScanCancelledError ||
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
    restoredAt?: Date | null;
    configSnapshot?: string;
    standardScanId?: string | null;
  }, extra?: {
    applicationUrl?: string;
    problemCount?: number;
    aiUsage?: ScanSummary['aiUsage'] extends infer T ? T : never;
  }): ScanSummary {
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
              estimatedCostUsd: usage.estimatedCostUsd,
              callCount: usage.callCount,
              budgetUsd: usage.budgetUsd,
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

  private async findReusableStandardScan(applicationId: string, startUrl: string) {
    const candidates = await this.prisma.scan.findMany({
      where: {
        targetApplicationId: applicationId,
        deletedAt: null,
        status: 'completed',
      },
      orderBy: { finishedAt: 'desc' },
    });
    return selectReusableStandardScan(candidates, startUrl);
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
    const counts = await this.countProblemsForScans([{ id: scanId, standardScanId, configSnapshot }]);
    return counts.get(scanId) ?? 0;
  }

  private async persistCheckpoint(
    scanId: string,
    patch: Partial<{
      completedStages: string[];
      lastCheckpoint: string | null;
      retryCount: number;
      reusedStandardScan: boolean;
      standardScanId: string | null;
    }>,
  ): Promise<void> {
    const scan = await this.prisma.scan.findUnique({ where: { id: scanId } });
    if (scan === null) {
      return;
    }
    await this.prisma.scan.update({
      where: { id: scanId },
      data: { configSnapshot: writeCheckpoint(scan.configSnapshot, patch) },
    });
  }

  private async markStageComplete(scanId: string, stage: string): Promise<void> {
    // A stage that was stopped early must run again after a restart.
    this.scanControl.throwIfCancelled();
    const scan = await this.prisma.scan.findUnique({ where: { id: scanId } });
    if (scan === null) {
      return;
    }
    const checkpoint = readCheckpoint(scan.configSnapshot);
    if (checkpoint.completedStages.includes(stage)) {
      return;
    }
    await this.persistCheckpoint(scanId, {
      completedStages: [...checkpoint.completedStages, stage],
      lastCheckpoint: stage,
    });
  }

  private async snapshotOf(scanId: string): Promise<string> {
    return (await this.prisma.scan.findUnique({ where: { id: scanId } }))?.configSnapshot ?? '';
  }

  private isAiQuotaOrPermanentFailure(error: unknown): boolean {
    return (
      error instanceof AiScanError &&
      (error.code === 'openai_quota' ||
        error.code === 'openai_auth' ||
        error.code === 'openai_model' ||
        error.code === 'openai_not_configured')
    );
  }

  private async finishLinkedStandardScan(
    scanId: string,
    status: 'failed' | 'cancelled',
    reason: string | null,
  ): Promise<void> {
    const scan = await this.prisma.scan.findUnique({ where: { id: scanId } });
    if (scan?.standardScanId == null) {
      return;
    }
    const standard = await this.prisma.scan.findUnique({ where: { id: scan.standardScanId } });
    if (standard !== null && isActiveScanStatus(standard.status)) {
      await this.finish(standard.id, status, reason);
    }
  }

  private async ensureStandardResults(
    aiScanId: string,
    startUrl: string,
    limits: DiscoveryLimits,
    apiOptions: { baseUrl: string; apiBaseUrl: string | null; openApiUrl?: string; mode: ScanMode },
  ): Promise<string> {
    const aiScan = await this.prisma.scan.findUnique({ where: { id: aiScanId } });
    if (aiScan === null) {
      throw new NotFoundException(`Scan ${aiScanId} was not found.`);
    }

    if (aiScan.standardScanId) {
      const existing = await this.prisma.scan.findUnique({ where: { id: aiScan.standardScanId } });
      if (existing !== null && existing.status === 'completed' && existing.deletedAt === null) {
        await this.persistProgress(aiScanId, 'standard_ready', 85);
        return existing.id;
      }
      if (existing !== null && existing.deletedAt === null) {
        if (existing.status === 'failed' || existing.status === 'cancelled' || existing.status === 'queued') {
          await this.prisma.scan.update({
            where: { id: existing.id },
            data: { status: 'running', failureReason: null, finishedAt: null, startedAt: existing.startedAt ?? new Date() },
          });
        }
        await this.runStandardPipeline(existing.id, startUrl, limits, { ...apiOptions, mode: 'standard' }, aiScanId, 85);
        await this.finish(existing.id, 'completed', null);
        return existing.id;
      }
    }

    // Created and linked together, so a database error cannot leave an active scan that nothing owns.
    const nested = await this.prisma.$transaction(async (tx) => {
      const created = await tx.scan.create({
        data: {
          targetApplicationId: aiScan.targetApplicationId,
          status: 'running',
          currentStage: 'discovery',
          progressPercent: 5,
          startedAt: new Date(),
          configSnapshot: JSON.stringify({
            kind: 'scan',
            mode: 'standard',
            stage: 'discovery',
            openApiUrl: apiOptions.openApiUrl,
            apiBaseUrl: apiOptions.apiBaseUrl,
            baseUrl: startUrl,
            completedStages: [],
            lastCheckpoint: null,
            retryCount: 0,
            ...limits,
          }),
        },
      });
      await tx.scan.update({ where: { id: aiScanId }, data: { standardScanId: created.id } });
      return created;
    });
    await this.persistCheckpoint(aiScanId, { standardScanId: nested.id, reusedStandardScan: false });

    try {
      await this.runStandardPipeline(nested.id, startUrl, limits, { ...apiOptions, mode: 'standard' }, aiScanId, 85);
      await this.finish(nested.id, 'completed', null);
    } catch (error) {
      // An interrupted Standard Scan stays active, so the restart continues it.
      if (!this.scanControl.isInterrupted()) {
        const outcome: ScanOutcome = this.isCancellationError(error)
          ? { status: 'cancelled', reason: this.cancellationReason(error) }
          : { status: 'failed', reason: failureReason(error, 'Standard Scan failed.') };
        // If this fails, the AI scan's own outcome ends the linked Standard Scan as well.
        await this.finish(nested.id, outcome.status, outcome.reason).catch((finishError: unknown) => {
          this.logger.error(`Could not save scan ${nested.id}. ${describeFailure(finishError)}`);
        });
      }
      throw error;
    }
    return nested.id;
  }

  private async runStandardPipeline(
    scanId: string,
    startUrl: string,
    limits: DiscoveryLimits,
    apiOptions: { baseUrl: string; apiBaseUrl: string | null; openApiUrl?: string; mode: ScanMode },
    displayScanId: string,
    progressEnd: number,
  ): Promise<void> {
    const scale = (value: number) => Math.round((value / 99) * progressEnd);
    const snapshot = async () => this.snapshotOf(scanId);

    await this.scanControl.checkpoint(displayScanId);
    if (!stageCompleted(await snapshot(), 'discovery')) {
      await this.advanceStage(scanId, 'discovery', scale(5), displayScanId);
      await this.discoveryService.execute(scanId, startUrl, limits, async () => {
        const routeCount = await this.prisma.discoveredRoute.count({ where: { scanId } });
        const percent = stageProgress(scale(5), scale(49), routeCount, limits.maxPages);
        await this.persistProgress(scanId, 'discovery', percent);
        if (displayScanId !== scanId) {
          await this.persistProgress(displayScanId, 'discovery', percent);
        }
        await this.scanControl.checkpoint(displayScanId);
      });
      await this.markStageComplete(scanId, 'discovery');
    }

    if (!stageCompleted(await snapshot(), 'browser')) {
      await this.advanceStage(scanId, 'browser', scale(50), displayScanId);
      await this.browserTestingService.execute(
        scanId,
        new URL(startUrl).origin,
        limits,
        async (completed, total) => {
          const percent = stageProgress(scale(50), scale(80), completed, total);
          await this.persistProgress(scanId, 'browser', percent);
          if (displayScanId !== scanId) {
            await this.persistProgress(displayScanId, 'browser', percent);
          }
          await this.scanControl.checkpoint(displayScanId);
        },
      );
      await this.markStageComplete(scanId, 'browser');
    }

    if (!stageCompleted(await snapshot(), 'accessibility')) {
      await this.advanceStage(scanId, 'accessibility', scale(80), displayScanId);
      await this.accessibilityTestingService.execute(
        scanId,
        new URL(startUrl).origin,
        limits,
        async (completed, total) => {
          const percent = stageProgress(scale(80), scale(85), completed, total);
          await this.persistProgress(scanId, 'accessibility', percent);
          if (displayScanId !== scanId) {
            await this.persistProgress(displayScanId, 'accessibility', percent);
          }
          await this.scanControl.checkpoint(displayScanId);
        },
      );
      await this.markStageComplete(scanId, 'accessibility');
    }

    if (!stageCompleted(await snapshot(), 'performance')) {
      await this.advanceStage(scanId, 'performance', scale(85), displayScanId);
      await this.performanceTestingService.execute(
        scanId,
        new URL(startUrl).origin,
        limits,
        async (completed, total) => {
          const percent = stageProgress(scale(85), scale(88), completed, total);
          await this.persistProgress(scanId, 'performance', percent);
          if (displayScanId !== scanId) {
            await this.persistProgress(displayScanId, 'performance', percent);
          }
          await this.scanControl.checkpoint(displayScanId);
        },
      );
      await this.markStageComplete(scanId, 'performance');
    }

    if (!stageCompleted(await snapshot(), 'api')) {
      await this.advanceStage(scanId, 'api', scale(88), displayScanId);
      await this.apiTestingService.execute(
        scanId,
        {
          ...apiOptions,
          executionTimeoutMs: limits.executionTimeoutMs,
        },
        async (completed, total) => {
          const percent = stageProgress(scale(88), scale(90), completed, total);
          await this.persistProgress(scanId, 'api', percent);
          if (displayScanId !== scanId) {
            await this.persistProgress(displayScanId, 'api', percent);
          }
          await this.scanControl.checkpoint(displayScanId);
        },
      );
      await this.markStageComplete(scanId, 'api');
    }

    if (!stageCompleted(await snapshot(), 'cross_layer')) {
      await this.advanceStage(scanId, 'cross_layer', scale(90), displayScanId);
      await this.crossLayerService.execute(
        scanId,
        limits.executionTimeoutMs,
        async (completed, total) => {
          const percent = stageProgress(scale(90), scale(94), completed, total);
          await this.persistProgress(scanId, 'cross_layer', percent);
          if (displayScanId !== scanId) {
            await this.persistProgress(displayScanId, 'cross_layer', percent);
          }
          await this.scanControl.checkpoint(displayScanId);
        },
      );
      await this.markStageComplete(scanId, 'cross_layer');
    }

    if (!stageCompleted(await snapshot(), 'security')) {
      await this.advanceStage(scanId, 'security', scale(94), displayScanId);
      await this.securityTestingService.execute(scanId, limits, async (completed, total) => {
        const percent = stageProgress(scale(94), scale(95), completed, total);
        await this.persistProgress(scanId, 'security', percent);
        if (displayScanId !== scanId) {
          await this.persistProgress(displayScanId, 'security', percent);
        }
        await this.scanControl.checkpoint(displayScanId);
      });
      await this.markStageComplete(scanId, 'security');
    }

    if (!stageCompleted(await snapshot(), 'intelligence')) {
      await this.advanceStage(scanId, 'intelligence', scale(95), displayScanId);
      await this.findingsService.execute(
        scanId,
        limits.executionTimeoutMs,
        async (completed, total) => {
          const percent = stageProgress(scale(95), scale(97), completed, total);
          await this.persistProgress(scanId, 'intelligence', percent);
          if (displayScanId !== scanId) {
            await this.persistProgress(displayScanId, 'intelligence', percent);
          }
          await this.scanControl.checkpoint(displayScanId);
        },
      );
      await this.markStageComplete(scanId, 'intelligence');
    }

    if (!stageCompleted(await snapshot(), 'regression')) {
      await this.advanceStage(scanId, 'regression', scale(98), displayScanId);
      await this.regressionTestingService.execute(
        scanId,
        limits.executionTimeoutMs,
        async (completed, total) => {
          const percent = stageProgress(scale(98), progressEnd, completed, total);
          await this.persistProgress(scanId, 'regression', percent);
          if (displayScanId !== scanId) {
            await this.persistProgress(displayScanId, 'regression', percent);
          }
          await this.scanControl.checkpoint(displayScanId);
        },
      );
      await this.markStageComplete(scanId, 'regression');
    }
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

function readShutdownTimeoutMs(): number {
  const parsed = Number(process.env.SCAN_SHUTDOWN_TIMEOUT_MS);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_SHUTDOWN_TIMEOUT_MS;
}

async function finishesWithin(work: Promise<void>, timeoutMs: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs);
  });
  try {
    return await Promise.race([work.then(() => true), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
