import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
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
import { CreateScanDto } from './dto/create-scan.dto.js';

export type ScanSummary = {
  id: string;
  applicationId: string;
  status: string;
  currentStage: string | null;
  progressPercent: number;
  failureReason: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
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

@Injectable()
export class ScansService implements OnModuleInit {
  private activeScanId: string | null = null;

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
  ) {}

  async onModuleInit(): Promise<void> {
    await this.prisma.scan.updateMany({
      where: { status: { in: ['queued', 'running'] } },
      data: {
        status: 'failed',
        currentStage: 'failed',
        failureReason: 'Scan was interrupted by a process restart.',
        finishedAt: new Date(),
      },
    });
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
    await this.assertNoConcurrentScan(application.id);
    await this.assertParentScan(dto.parentScanId, application.id);

    const limits = resolveDiscoveryLimits({
      maxPages: dto.maxPages,
      maxDepth: dto.maxDepth,
      navigationTimeoutMs: dto.navigationTimeoutMs,
      executionTimeoutMs: dto.executionTimeoutMs,
    });

    const scan = await this.prisma.scan.create({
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

    this.activeScanId = scan.id;
    void this.execute(scan.id, startUrl, limits, {
      baseUrl: startUrl,
      apiBaseUrl: application.apiBaseUrl,
      openApiUrl: dto.openApiUrl,
    });
    return this.findOne(scan.id);
  }

  async findAll(applicationId?: string): Promise<ScanSummary[]> {
    const scans = await this.prisma.scan.findMany({
      where: applicationId ? { targetApplicationId: applicationId } : undefined,
      orderBy: { createdAt: 'desc' },
    });
    return scans.map((scan) => this.toSummary(scan));
  }

  async findOne(id: string): Promise<ScanDetails> {
    const scan = await this.prisma.scan.findUnique({
      where: { id },
      include: {
        discoveredRoutes: { orderBy: { createdAt: 'asc' } },
        discoveredElements: { orderBy: { createdAt: 'asc' } },
        testResults: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (scan === null) {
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

  async cancel(id: string): Promise<ScanDetails> {
    const scan = await this.prisma.scan.findUnique({ where: { id } });
    if (scan === null) {
      throw new NotFoundException(`Scan ${id} was not found.`);
    }
    if (scan.status !== 'queued' && scan.status !== 'running') {
      throw new ConflictException('Only a queued or running scan can be cancelled.');
    }

    await this.discoveryService.cancel();
    await this.browserTestingService.cancel();
    await this.accessibilityTestingService.cancel();
    await this.performanceTestingService.cancel();
    this.apiTestingService.cancel();
    this.crossLayerService.cancel();
    this.findingsService.cancel();
    this.regressionTestingService.cancel();
    this.securityTestingService.cancel();
    await this.finish(id, 'cancelled', 'Scan was cancelled.');
    if (this.activeScanId === id) {
      this.activeScanId = null;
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
      if (this.activeScanId === scanId) {
        this.activeScanId = null;
      }
      return;
    }

    try {
      await this.discoveryService.execute(scanId, startUrl, limits, async () => {
        await this.updateDiscoveryProgress(scanId, limits.maxPages);
      });
      await this.prisma.scan.updateMany({
        where: { id: scanId, status: 'running' },
        data: {
          currentStage: 'browser',
          progressPercent: 50,
        },
      });
      await this.browserTestingService.execute(
        scanId,
        new URL(startUrl).origin,
        limits,
        async (completed, total) => {
          await this.updateBrowserProgress(scanId, completed, total);
        },
      );
      await this.prisma.scan.updateMany({
        where: { id: scanId, status: 'running' },
        data: {
          currentStage: 'accessibility',
          progressPercent: 80,
        },
      });
      await this.accessibilityTestingService.execute(
        scanId,
        new URL(startUrl).origin,
        limits,
        async (completed, total) => {
          await this.updateAccessibilityProgress(scanId, completed, total);
        },
      );
      await this.prisma.scan.updateMany({
        where: { id: scanId, status: 'running' },
        data: {
          currentStage: 'performance',
          progressPercent: 85,
        },
      });
      await this.performanceTestingService.execute(
        scanId,
        new URL(startUrl).origin,
        limits,
        async (completed, total) => {
          await this.updatePerformanceProgress(scanId, completed, total);
        },
      );
      await this.prisma.scan.updateMany({
        where: { id: scanId, status: 'running' },
        data: {
          currentStage: 'api',
          progressPercent: 88,
        },
      });
      await this.apiTestingService.execute(
        scanId,
        {
          ...apiOptions,
          executionTimeoutMs: limits.executionTimeoutMs,
        },
        async (completed, total) => {
          await this.updateApiProgress(scanId, completed, total);
        },
      );
      await this.prisma.scan.updateMany({
        where: { id: scanId, status: 'running' },
        data: {
          currentStage: 'cross_layer',
          progressPercent: 90,
        },
      });
      await this.crossLayerService.execute(
        scanId,
        limits.executionTimeoutMs,
        async (completed, total) => {
          await this.updateCrossLayerProgress(scanId, completed, total);
        },
      );
      await this.prisma.scan.updateMany({
        where: { id: scanId, status: 'running' },
        data: {
          currentStage: 'security',
          progressPercent: 94,
        },
      });
      await this.securityTestingService.execute(scanId, limits, async (completed, total) => {
        await this.updateSecurityProgress(scanId, completed, total);
      });
      await this.prisma.scan.updateMany({
        where: { id: scanId, status: 'running' },
        data: {
          currentStage: 'intelligence',
          progressPercent: 95,
        },
      });
      await this.findingsService.execute(
        scanId,
        limits.executionTimeoutMs,
        async (completed, total) => {
          await this.updateIntelligenceProgress(scanId, completed, total);
        },
      );
      await this.prisma.scan.updateMany({
        where: { id: scanId, status: 'running' },
        data: {
          currentStage: 'regression',
          progressPercent: 98,
        },
      });
      await this.regressionTestingService.execute(
        scanId,
        limits.executionTimeoutMs,
        async (completed, total) => {
          await this.updateRegressionProgress(scanId, completed, total);
        },
      );
      await this.finish(scanId, 'completed', null);
    } catch (error) {
      if (
        error instanceof DiscoveryCancelledError ||
        error instanceof BrowserTestingCancelledError ||
        error instanceof AccessibilityCancelledError ||
        error instanceof PerformanceCancelledError ||
        error instanceof ApiTestingCancelledError ||
        error instanceof CrossLayerCancelledError ||
        error instanceof FindingsCancelledError ||
        error instanceof RegressionCancelledError ||
        error instanceof SecurityCancelledError
      ) {
        await this.finish(scanId, 'cancelled', error.message);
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
      if (this.isBrowserOpen()) {
        await this.discoveryService.cancel();
        await this.browserTestingService.cancel();
        await this.accessibilityTestingService.cancel();
        await this.performanceTestingService.cancel();
      }
      this.apiTestingService.cancel();
      this.crossLayerService.cancel();
      this.findingsService.cancel();
      this.regressionTestingService.cancel();
      this.securityTestingService.cancel();
      if (this.activeScanId === scanId) {
        this.activeScanId = null;
      }
    }
  }

  private async updateDiscoveryProgress(scanId: string, maxPages: number): Promise<void> {
    const current = await this.prisma.scan.findUnique({ where: { id: scanId } });
    if (current === null || current.status !== 'running') {
      return;
    }

    const routeCount = await this.prisma.discoveredRoute.count({ where: { scanId } });
    const progressPercent = Math.min(95, Math.max(5, Math.round((routeCount / maxPages) * 100)));
    await this.prisma.scan.update({
      where: { id: scanId },
      data: {
        currentStage: 'discovery',
        progressPercent,
      },
    });
  }

  private async updateBrowserProgress(
    scanId: string,
    completed: number,
    total: number,
  ): Promise<void> {
    const current = await this.prisma.scan.findUnique({ where: { id: scanId } });
    if (current === null || current.status !== 'running') {
      return;
    }

    const progressPercent = Math.min(80, 50 + Math.round((completed / Math.max(total, 1)) * 30));
    await this.prisma.scan.update({
      where: { id: scanId },
      data: {
        currentStage: 'browser',
        progressPercent,
      },
    });
  }

  private async updateAccessibilityProgress(
    scanId: string,
    completed: number,
    total: number,
  ): Promise<void> {
    const current = await this.prisma.scan.findUnique({ where: { id: scanId } });
    if (current === null || current.status !== 'running') {
      return;
    }

    const progressPercent = Math.min(85, 80 + Math.round((completed / Math.max(total, 1)) * 5));
    await this.prisma.scan.update({
      where: { id: scanId },
      data: {
        currentStage: 'accessibility',
        progressPercent,
      },
    });
  }

  private async updatePerformanceProgress(
    scanId: string,
    completed: number,
    total: number,
  ): Promise<void> {
    const current = await this.prisma.scan.findUnique({ where: { id: scanId } });
    if (current === null || current.status !== 'running') {
      return;
    }

    const progressPercent = Math.min(88, 85 + Math.round((completed / Math.max(total, 1)) * 3));
    await this.prisma.scan.update({
      where: { id: scanId },
      data: {
        currentStage: 'performance',
        progressPercent,
      },
    });
  }

  private async updateApiProgress(
    scanId: string,
    completed: number,
    total: number,
  ): Promise<void> {
    const current = await this.prisma.scan.findUnique({ where: { id: scanId } });
    if (current === null || current.status !== 'running') {
      return;
    }

    const progressPercent = Math.min(90, 88 + Math.round((completed / Math.max(total, 1)) * 2));
    await this.prisma.scan.update({
      where: { id: scanId },
      data: {
        currentStage: 'api',
        progressPercent,
      },
    });
  }

  private async updateCrossLayerProgress(
    scanId: string,
    completed: number,
    total: number,
  ): Promise<void> {
    const current = await this.prisma.scan.findUnique({ where: { id: scanId } });
    if (current === null || current.status !== 'running') {
      return;
    }

    const progressPercent = Math.min(94, 90 + Math.round((completed / Math.max(total, 1)) * 4));
    await this.prisma.scan.update({
      where: { id: scanId },
      data: {
        currentStage: 'cross_layer',
        progressPercent,
      },
    });
  }

  private async updateSecurityProgress(
    scanId: string,
    completed: number,
    total: number,
  ): Promise<void> {
    const current = await this.prisma.scan.findUnique({ where: { id: scanId } });
    if (current === null || current.status !== 'running') {
      return;
    }

    const progressPercent = Math.min(95, 94 + Math.round((completed / Math.max(total, 1)) * 1));
    await this.prisma.scan.update({
      where: { id: scanId },
      data: {
        currentStage: 'security',
        progressPercent,
      },
    });
  }

  private async updateIntelligenceProgress(
    scanId: string,
    completed: number,
    total: number,
  ): Promise<void> {
    const current = await this.prisma.scan.findUnique({ where: { id: scanId } });
    if (current === null || current.status !== 'running') {
      return;
    }

    const progressPercent = Math.min(97, 95 + Math.round((completed / Math.max(total, 1)) * 2));
    await this.prisma.scan.update({
      where: { id: scanId },
      data: {
        currentStage: 'intelligence',
        progressPercent,
      },
    });
  }

  private async updateRegressionProgress(
    scanId: string,
    completed: number,
    total: number,
  ): Promise<void> {
    const current = await this.prisma.scan.findUnique({ where: { id: scanId } });
    if (current === null || current.status !== 'running') {
      return;
    }

    const progressPercent = Math.min(99, 98 + Math.round((completed / Math.max(total, 1)) * 1));
    await this.prisma.scan.update({
      where: { id: scanId },
      data: {
        currentStage: 'regression',
        progressPercent,
      },
    });
  }

  private async finish(
    scanId: string,
    status: 'completed' | 'failed' | 'cancelled',
    failureReason: string | null,
  ): Promise<void> {
    const current = await this.prisma.scan.findUnique({ where: { id: scanId } });
    if (current === null || (current.status !== 'queued' && current.status !== 'running')) {
      return;
    }

    await this.prisma.scan.update({
      where: { id: scanId },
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
    if (parent === null) {
      throw new NotFoundException(`Scan ${parentScanId} was not found.`);
    }
    if (parent.targetApplicationId !== applicationId) {
      throw new BadRequestException('parentScanId must belong to the same application.');
    }
    if (parent.status !== 'completed') {
      throw new BadRequestException('parentScanId must reference a completed scan.');
    }
  }

  private async assertNoConcurrentScan(applicationId: string): Promise<void> {
    const activeForApplication = await this.prisma.scan.findFirst({
      where: {
        targetApplicationId: applicationId,
        status: { in: ['queued', 'running'] },
      },
    });
    const anyActive = await this.prisma.scan.findFirst({
      where: { status: { in: ['queued', 'running'] } },
    });
    if (activeForApplication !== null || anyActive !== null || this.activeScanId !== null) {
      throw new ConflictException('A scan is already queued or running.');
    }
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
  }): ScanSummary {
    return {
      id: scan.id,
      applicationId: scan.targetApplicationId,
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
