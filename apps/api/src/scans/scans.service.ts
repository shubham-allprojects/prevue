import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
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
import { assertAllowedApiUrl } from '../api-testing/safe-fetch.js';
import { resolveDiscoveryLimits, type DiscoveryLimits } from '../discovery/discovery-limits.js';
import { InstanceLock } from '../database/instance-lock.js';
import { DiscoveryService } from '../discovery/discovery.service.js';
import { BrowserTestingService } from '../browser-testing/browser-testing.service.js';
import { AccessibilityTestingService } from '../accessibility/accessibility.service.js';
import { PerformanceTestingService } from '../performance/performance.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ReportsService } from '../reports/reports.service.js';
import { notConfiguredHttpError } from '../ai-scan/ai-scan.errors.js';
import { AiScanService } from '../ai-scan/ai-scan.service.js';
import { parseScanMode, type ScanMode } from '../ai-scan/ai-scan.types.js';
import { isOpenAiConfigured } from '../openai/openai-config.js';
import {
  readCheckpoint,
  selectReusableStandardScan,
  writeCheckpoint,
} from './scan-orchestration.js';
import { readScanBrowserPlan, writeBrowserPlan } from '../browser/scan-browser.js';
import { CreateScanDto } from './dto/create-scan.dto.js';
import type { GetScanDto, ListScansDto } from './dto/list-scans.dto.js';
import {
  ScanExecutionService,
  type ScanExecutionHost,
  type ScanExecutionOptions,
} from './scan-execution.service.js';
import {
  ScanReadsService,
  readScanLimits,
  type PaginatedScanDetails,
} from './scan-reads.service.js';
import type { PaginatedScans, ScanSummary } from './scan-types.js';
import { ScanControl } from './scan-control.js';
import {
  isAiScanEnabled,
  isPublicMode,
  PUBLIC_MAX_PAGES,
  PUBLIC_SCAN_DURATION_MS,
} from '../common/public-mode.js';
import { PublicScanQuotaService } from './public-scan-quota.service.js';

export type { PaginatedScans, ScanDetails, ScanSummary } from './scan-types.js';
import { describeFailure, failureReason } from './scan-failure.js';
import { ACTIVE_SCAN_STATUSES, isActiveScanStatus, isTerminalScanStatus } from './scan-progress.js';

function prepareRetrySnapshot(configSnapshot: string, limits: DiscoveryLimits): string {
  const plan = readScanBrowserPlan(configSnapshot);
  const failedBrowsers = plan?.failed.map((item) => item.browser) ?? [];
  let next = configSnapshot;
  if (plan !== null && failedBrowsers.length > 0) {
    next = writeBrowserPlan(next, { ...plan, failed: [], current: null });
  }
  const checkpoint = readCheckpoint(next);
  const drop = new Set(
    failedBrowsers.flatMap((browser) => [`browser:${browser}`, `accessibility:${browser}`]),
  );
  next = writeCheckpoint(next, {
    retryCount: 0,
    completedStages: checkpoint.completedStages.filter(
      (stage) => !drop.has(stage) && stage !== 'browser' && stage !== 'accessibility',
    ),
  });
  try {
    const parsed = JSON.parse(next) as Record<string, unknown>;
    return JSON.stringify({ ...parsed, ...limits });
  } catch {
    return next;
  }
}

const INTERRUPTED_REASON = 'Scan was interrupted because the API process stopped.';
const PAUSE_WAIT_MS = 60000;
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 15000;
const DATABASE_ATTEMPTS = 3;
const DATABASE_RETRY_MS = 500;
const UNSAVED_RETRY_MS = 5000;

type ScanOutcome = { status: 'completed' | 'failed' | 'cancelled'; reason: string | null };

@Injectable()
export class ScansService implements OnModuleDestroy, ScanExecutionHost {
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
    private readonly reportsService: ReportsService,
    private readonly scanControl: ScanControl,
    private readonly aiScanService: AiScanService,
    private readonly instanceLock: InstanceLock,
    private readonly scanReads: ScanReadsService,
    private readonly scanExecution: ScanExecutionService,
    private readonly publicScanQuota: PublicScanQuotaService,
  ) {
    this.scanExecution.attach(this);
  }

  // Called once this process owns the data folder and the port. Never throws, so the API stays available.
  async startRecovery(): Promise<void> {
    for (let attempt = 1; !this.shuttingDown; attempt += 1) {
      try {
        await this.withLifecycleLock(() => this.recoverInterruptedScans());
        return;
      } catch (error) {
        this.logger.error(`Scan recovery attempt ${attempt} failed. ${describeFailure(error)}`);
        if (attempt >= DATABASE_ATTEMPTS) {
          this.logger.error(
            'Interrupted scans were left unchanged. Restart Prevue to recover them.',
          );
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
    this.logger.error(
      'A scan did not stop in time. It stays interrupted and resumes at the next start.',
    );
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
    await this.scanExecution.releaseResources();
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

  async create(dto: CreateScanDto): Promise<ScanSummary> {
    const application = await this.applicationsService.findOne(dto.applicationId);
    const startUrl = await this.validateStartUrl(application.baseUrl);
    const openApiUrl = await this.validateOpenApiUrl(
      dto.openApiUrl,
      startUrl,
      application.apiBaseUrl,
    );
    await this.assertParentScan(dto.parentScanId, application.id);
    const mode: ScanMode = dto.mode === 'ai_advanced' ? 'ai_advanced' : 'standard';
    this.assertAiScanAllowed(mode);
    if (mode === 'ai_advanced' && process.env.AI_SCAN_SCRIPTED !== '1' && !isOpenAiConfigured()) {
      throw notConfiguredHttpError();
    }

    const limits = this.resolveScanLimits(dto, mode);
    const browser = 'chromium';

    const reusableStandard =
      mode === 'ai_advanced' ? await this.findReusableStandardScan(application.id, startUrl) : null;

    const scan = await this.withLifecycleLock(async () => {
      this.assertAcceptingScans();
      await this.saveOutstandingOutcomes();
      const created = await this.prisma.$transaction(async (tx) => {
        const clientIp = await this.publicScanQuota.assertCanStart(tx);
        const anyActive = await tx.scan.findFirst({
          where: { status: { in: [...ACTIVE_SCAN_STATUSES] }, deletedAt: null },
        });
        if (anyActive !== null || this.scanControl.activeScanId() !== null) {
          throw new ConflictException('A scan is already queued, running, or paused.');
        }
        const scan = await tx.scan.create({
          data: {
            targetApplicationId: application.id,
            parentScanId: dto.parentScanId,
            standardScanId: reusableStandard?.id ?? null,
            status: 'queued',
            currentStage: 'queued',
            progressPercent: 0,
            historyAt: new Date(),
            configSnapshot: JSON.stringify({
              kind: 'scan',
              mode,
              browser,
              stage: 'browsers',
              openApiUrl,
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
        await this.publicScanQuota.recordStart(clientIp, scan.id, tx);
        return scan;
      });
      this.startExecution(created.id, startUrl, limits, {
        baseUrl: startUrl,
        apiBaseUrl: application.apiBaseUrl,
        openApiUrl,
        mode,
      });
      return created;
    });
    return this.findOne(scan.id);
  }

  async findAll(query: ListScansDto = {}): Promise<PaginatedScans> {
    return this.scanReads.findAll(query);
  }

  findOne(id: string): Promise<ScanSummary> {
    return this.scanReads.findOne(id);
  }

  findDetailsPage(id: string, query: GetScanDto): Promise<PaginatedScanDetails> {
    return this.scanReads.findDetailsPage(id, query);
  }

  async pause(id: string): Promise<ScanSummary> {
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

  async resume(id: string): Promise<ScanSummary> {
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

  async cancel(id: string): Promise<ScanSummary> {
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
      await this.scanExecution.releaseResources();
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

  async retry(id: string): Promise<ScanSummary> {
    const scan = await this.requireScan(id);
    if (scan.status !== 'failed') {
      throw new ConflictException('Only a failed scan can be retried.');
    }

    const application = await this.applicationsService.findOne(scan.targetApplicationId);
    const startUrl = await this.validateStartUrl(application.baseUrl);
    const mode = parseScanMode(scan.configSnapshot);
    this.assertAiScanAllowed(mode);
    const storedLimits = readScanLimits(scan.configSnapshot);
    const currentLimits = this.resolveScanLimits({}, mode);
    const limits = {
      ...storedLimits,
      executionTimeoutMs: Math.max(
        storedLimits.executionTimeoutMs,
        currentLimits.executionTimeoutMs,
      ),
    };
    const retrySnapshot = prepareRetrySnapshot(scan.configSnapshot, limits);
    let storedOpenApiUrl: string | undefined;
    try {
      storedOpenApiUrl = (JSON.parse(scan.configSnapshot) as { openApiUrl?: string }).openApiUrl;
    } catch {
      storedOpenApiUrl = undefined;
    }
    const openApiUrl = await this.validateOpenApiUrl(
      storedOpenApiUrl,
      startUrl,
      application.apiBaseUrl,
    );

    await this.withLifecycleLock(async () => {
      this.assertAcceptingScans();
      await this.saveOutstandingOutcomes();
      await this.prisma.$transaction(async (tx) => {
        const clientIp = await this.publicScanQuota.assertCanStart(tx);
        const anyActive = await tx.scan.findFirst({
          where: { status: { in: [...ACTIVE_SCAN_STATUSES] }, deletedAt: null },
        });
        if (anyActive !== null || this.scanControl.activeScanId() !== null) {
          throw new ConflictException('A scan is already queued, running, or paused.');
        }
        await tx.scan.update({
          where: { id },
          data: {
            status: 'queued',
            currentStage: scan.currentStage === 'failed' ? 'queued' : scan.currentStage,
            failureReason: null,
            finishedAt: null,
            configSnapshot: retrySnapshot,
          },
        });
        await this.publicScanQuota.recordStart(clientIp, id, tx);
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

  async finish(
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
      this.logger.error(
        `The report for scan ${scanId} could not be stored. ${describeFailure(error)}`,
      );
    });
  }

  async saveOutcome(scanId: string, outcome: ScanOutcome): Promise<void> {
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

  async persistInterruptedCheckpoint(reason: string): Promise<void> {
    const interrupted = await this.prisma.scan.findMany({
      where: { status: { in: [...ACTIVE_SCAN_STATUSES] }, deletedAt: null },
    });
    for (const scan of interrupted) {
      await this.scanExecution.persistCheckpoint(scan.id, {
        lastCheckpoint: scan.currentStage,
      });
      await this.prisma.scan.updateMany({
        where: { id: scan.id, status: { in: [...ACTIVE_SCAN_STATUSES] } },
        data: { failureReason: reason },
      });
    }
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
    options: ScanExecutionOptions,
  ): void {
    this.scanControl.bind(scanId);
    this.execution = this.scanExecution
      .execute(scanId, startUrl, limits, options)
      .catch((error: unknown) => {
        this.logger.error(`Scan ${scanId} ended unexpectedly. ${describeFailure(error)}`);
      })
      .finally(() => {
        this.execution = null;
      });
  }

  // Ends a scan together with the Standard Scan it started, so neither is left active.
  private async recordOutcome(scanId: string, outcome: ScanOutcome): Promise<void> {
    if (outcome.status !== 'completed') {
      await this.finishLinkedStandardScan(scanId, outcome.status, outcome.reason);
    }
    await this.finish(scanId, outcome.status, outcome.reason);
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
        this.logger.log(
          `Saved scan ${scanId} as ${outcome.status} after an earlier database error.`,
        );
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
      const limits = readScanLimits(primary.configSnapshot);
      const mode = parseScanMode(primary.configSnapshot);
      let storedOpenApiUrl: string | undefined;
      try {
        storedOpenApiUrl = (JSON.parse(primary.configSnapshot) as { openApiUrl?: string }).openApiUrl;
      } catch {
        storedOpenApiUrl = undefined;
      }
      const openApiUrl = await this.validateOpenApiUrl(
        storedOpenApiUrl,
        startUrl,
        application.apiBaseUrl,
      );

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

  private async waitForStatus(id: string, statuses: string[]): Promise<ScanSummary> {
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

  private assertAiScanAllowed(mode: ScanMode): void {
    if (mode === 'ai_advanced' && !isAiScanEnabled()) {
      throw new ForbiddenException('AI Advanced Scan is currently disabled.');
    }
  }

  private resolveScanLimits(
    dto: Pick<CreateScanDto, 'maxPages' | 'maxDepth' | 'navigationTimeoutMs' | 'executionTimeoutMs'>,
    mode: ScanMode,
  ): DiscoveryLimits {
    const limits = resolveDiscoveryLimits({
      maxPages: dto.maxPages,
      maxDepth: dto.maxDepth,
      navigationTimeoutMs: dto.navigationTimeoutMs,
      executionTimeoutMs: dto.executionTimeoutMs ?? (mode === 'ai_advanced' ? 300000 : undefined),
    });
    if (!isPublicMode()) {
      return limits;
    }
    return {
      ...limits,
      maxPages: Math.min(limits.maxPages, PUBLIC_MAX_PAGES),
      executionTimeoutMs: Math.min(limits.executionTimeoutMs, PUBLIC_SCAN_DURATION_MS),
    };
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

  private async validateOpenApiUrl(
    openApiUrl: string | undefined,
    startUrl: string,
    apiBaseUrl: string | null,
  ): Promise<string | undefined> {
    if (openApiUrl === undefined || openApiUrl.trim() === '') {
      return undefined;
    }
    try {
      const trimmed = openApiUrl.trim();
      if (!/^https?:\/\//i.test(trimmed) && !trimmed.startsWith('/')) {
        throw new TargetUrlValidationError(
          'URL must be a valid absolute URL or a path on the target.',
        );
      }
      const resolved = new URL(trimmed, startUrl).toString();
      const allowedOrigins = new Set<string>([new URL(startUrl).origin]);
      if (apiBaseUrl !== null) {
        allowedOrigins.add(new URL(apiBaseUrl).origin);
      }
      return await assertAllowedApiUrl(resolved, allowedOrigins);
    } catch (error) {
      if (error instanceof TargetUrlValidationError || error instanceof TypeError) {
        throw new BadRequestException(
          `openApiUrl: ${error instanceof Error ? error.message : 'URL is not allowed.'}`,
        );
      }
      throw error;
    }
  }

  private async assertParentScan(
    parentScanId: string | undefined,
    applicationId: string,
  ): Promise<void> {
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
