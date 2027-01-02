import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AccessibilityCancelledError } from '../accessibility/accessibility.errors.js';
import { AccessibilityTestingService } from '../accessibility/accessibility.service.js';
import { AiScanCancelledError, AiScanError } from '../ai-scan/ai-scan.errors.js';
import { AiScanService } from '../ai-scan/ai-scan.service.js';
import type { ScanMode } from '../ai-scan/ai-scan.types.js';
import { ApiTestingCancelledError } from '../api-testing/api-testing.errors.js';
import { ApiTestingService } from '../api-testing/api-testing.service.js';
import { BrowserTestingCancelledError } from '../browser-testing/browser-testing.errors.js';
import { BrowserTestingService } from '../browser-testing/browser-testing.service.js';
import { CrossLayerCancelledError } from '../cross-layer/cross-layer.errors.js';
import { CrossLayerService } from '../cross-layer/cross-layer.service.js';
import { DiscoveryCancelledError } from '../discovery/discovery-crawler.js';
import type { DiscoveryLimits } from '../discovery/discovery-limits.js';
import { DiscoveryService } from '../discovery/discovery.service.js';
import { FindingsCancelledError } from '../findings/findings.errors.js';
import { FindingsService } from '../findings/findings.service.js';
import { PerformanceCancelledError } from '../performance/performance.errors.js';
import { PerformanceTestingService } from '../performance/performance.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RegressionCancelledError } from '../regression/regression.errors.js';
import { RegressionTestingService } from '../regression/regression.service.js';
import { SecurityCancelledError } from '../security/security.errors.js';
import { SecurityTestingService } from '../security/security.service.js';
import { ScanCancelledSignal, ScanControl } from './scan-control.js';
import { describeFailure, failureReason } from './scan-failure.js';
import { readCheckpoint, stageCompleted, writeCheckpoint } from './scan-orchestration.js';
import { nextProgressPercent, stageProgress } from './scan-progress.js';
import { readScanBrowser, readScanBrowserPlan } from '../browser/scan-browser.js';
import {
  detectAndStoreBrowserPlan,
  markBrowserExecuted,
  markBrowserFailed,
  setActiveScanBrowser,
} from '../browser/scan-browser-plan.js';
import { CrossBrowserCompareService } from '../browser-testing/cross-browser-compare.js';
import { isAiScanEnabled, isPublicMode, PUBLIC_SCAN_DURATION_MS } from '../common/public-mode.js';
import { classifyRetryableFailure, maxAutomaticRetries, retryDelayMs } from './scan-retry.js';

const INTERRUPTED_REASON = 'Scan was interrupted because the API process stopped.';

export type ScanExecutionOptions = {
  baseUrl: string;
  apiBaseUrl: string | null;
  openApiUrl?: string;
  mode: ScanMode;
};

export type ScanExecutionHost = {
  finish(
    scanId: string,
    status: 'completed' | 'failed' | 'cancelled',
    failureReason: string | null,
  ): Promise<void>;
  saveOutcome(
    scanId: string,
    outcome: { status: 'completed' | 'failed' | 'cancelled'; reason: string | null },
  ): Promise<void>;
  persistInterruptedCheckpoint(reason: string): Promise<void>;
};

@Injectable()
export class ScanExecutionService {
  private readonly logger = new Logger(ScanExecutionService.name);
  private host: ScanExecutionHost | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly discoveryService: DiscoveryService,
    private readonly browserTestingService: BrowserTestingService,
    private readonly accessibilityTestingService: AccessibilityTestingService,
    private readonly performanceTestingService: PerformanceTestingService,
    private readonly apiTestingService: ApiTestingService,
    private readonly crossLayerService: CrossLayerService,
    private readonly findingsService: FindingsService,
    private readonly regressionTestingService: RegressionTestingService,
    private readonly securityTestingService: SecurityTestingService,
    private readonly scanControl: ScanControl,
    private readonly aiScanService: AiScanService,
    private readonly crossBrowserCompare: CrossBrowserCompareService,
  ) {}

  attach(host: ScanExecutionHost): void {
    this.host = host;
  }

  async execute(
    scanId: string,
    startUrl: string,
    limits: DiscoveryLimits,
    apiOptions: ScanExecutionOptions,
  ): Promise<void> {
    try {
      const current = await this.prisma.scan.findUnique({ where: { id: scanId } });
      const started = await this.prisma.scan.updateMany({
        where: { id: scanId, status: 'queued' },
        data: {
          status: 'running',
          currentStage:
            current?.currentStage === 'queued' || current?.currentStage == null
              ? 'browsers'
              : current.currentStage,
          progressPercent:
            current?.progressPercent && current.progressPercent > 0 ? current.progressPercent : 2,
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
        if (apiOptions.mode === 'ai_advanced' && !isAiScanEnabled()) {
          throw new Error('AI Advanced Scan is currently disabled.');
        }
        if (apiOptions.mode === 'standard') {
          await this.runStandardPipeline(scanId, startUrl, limits, apiOptions, scanId, 99);
          await this.requireHost().finish(scanId, 'completed', null);
          return;
        }

        const standardScanId = await this.ensureStandardResults(
          scanId,
          startUrl,
          limits,
          apiOptions,
        );
        await this.prisma.scan.update({
          where: { id: scanId },
          data: { standardScanId },
        });
        await this.persistCheckpoint(scanId, {
          standardScanId,
          lastCheckpoint: 'standard_ready',
        });

        const aiSnapshot =
          (await this.prisma.scan.findUnique({ where: { id: scanId } }))?.configSnapshot ?? '';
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
              await this.requireHost().finish(scanId, 'completed', null);
              return;
            }
            throw error;
          }
        }
        await this.requireHost().finish(scanId, 'completed', null);
      });
    } catch (error) {
      if (this.scanControl.isInterrupted()) {
        await this.requireHost().persistInterruptedCheckpoint(INTERRUPTED_REASON);
        return;
      }
      if (this.wasCancelled(error)) {
        await this.requireHost().saveOutcome(scanId, {
          status: 'cancelled',
          reason: this.cancellationReason(error),
        });
        return;
      }
      this.logger.error(`Scan ${scanId} failed. ${describeFailure(error)}`);
      await this.requireHost().saveOutcome(scanId, {
        status: 'failed',
        reason: failureReason(error, 'Scan execution failed.'),
      });
    } finally {
      await this.releaseResources();
      this.scanControl.release(scanId);
    }
  }

  async persistCheckpoint(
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

  async releaseResources(): Promise<void> {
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

  private requireHost(): ScanExecutionHost {
    if (this.host === null) {
      throw new Error('Scan execution host is not attached.');
    }
    return this.host;
  }

  private async runWithAutomaticRetry(scanId: string, work: () => Promise<void>): Promise<void> {
    for (;;) {
      try {
        this.discoveryService.resetCancellation();
        this.aiScanService.resetCancellation();
        await work();
        return;
      } catch (error) {
        if (this.wasCancelled(error)) {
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

  private async markStageComplete(scanId: string, stage: string): Promise<void> {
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

  private wasCancelled(error: unknown): boolean {
    return this.isCancellationError(error) || this.scanControl.isCancelled();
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
    if (this.scanControl.isCancelled() && !this.isCancellationError(error)) {
      return 'Scan was cancelled.';
    }
    if (error instanceof ScanCancelledSignal) {
      return 'Scan was cancelled.';
    }
    return error instanceof Error ? error.message : 'Scan was cancelled.';
  }

  private async ensureStandardResults(
    aiScanId: string,
    startUrl: string,
    limits: DiscoveryLimits,
    apiOptions: ScanExecutionOptions,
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
        if (
          existing.status === 'failed' ||
          existing.status === 'cancelled' ||
          existing.status === 'queued'
        ) {
          await this.prisma.scan.update({
            where: { id: existing.id },
            data: {
              status: 'running',
              failureReason: null,
              finishedAt: null,
              startedAt: existing.startedAt ?? new Date(),
            },
          });
        }
        await this.runStandardPipeline(
          existing.id,
          startUrl,
          limits,
          { ...apiOptions, mode: 'standard' },
          aiScanId,
          85,
        );
        await this.requireHost().finish(existing.id, 'completed', null);
        return existing.id;
      }
    }

    const nested = await this.prisma.$transaction(async (tx) => {
      const created = await tx.scan.create({
        data: {
          targetApplicationId: aiScan.targetApplicationId,
          status: 'running',
          currentStage: 'browsers',
          progressPercent: 2,
          historyAt: new Date(),
          startedAt: new Date(),
          configSnapshot: JSON.stringify({
            kind: 'scan',
            mode: 'standard',
            stage: 'browsers',
            browser: readScanBrowser(aiScan.configSnapshot),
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
    await this.persistCheckpoint(aiScanId, {
      standardScanId: nested.id,
      reusedStandardScan: false,
    });

    try {
      await this.runStandardPipeline(
        nested.id,
        startUrl,
        limits,
        { ...apiOptions, mode: 'standard' },
        aiScanId,
        85,
      );
      await this.requireHost().finish(nested.id, 'completed', null);
    } catch (error) {
      if (!this.scanControl.isInterrupted()) {
        const outcome = this.wasCancelled(error)
          ? { status: 'cancelled' as const, reason: this.cancellationReason(error) }
          : { status: 'failed' as const, reason: failureReason(error, 'Standard Scan failed.') };
        await this.requireHost()
          .finish(nested.id, outcome.status, outcome.reason)
          .catch((finishError: unknown) => {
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
    apiOptions: ScanExecutionOptions,
    displayScanId: string,
    progressEnd: number,
  ): Promise<void> {
    const scale = (value: number) => Math.round((value / 99) * progressEnd);
    const snapshot = async () => this.snapshotOf(scanId);
    let stageLimits = limits;
    const refreshLimits = async () => {
      stageLimits = await this.publicStageLimits(scanId, limits);
    };

    await this.scanControl.checkpoint(displayScanId);
    if (!stageCompleted(await snapshot(), 'browsers')) {
      await this.advanceStage(scanId, 'browsers', scale(2), displayScanId);
      const plan = await detectAndStoreBrowserPlan(this.prisma, scanId);
      if (plan.available.length === 0) {
        const reasons = plan.unavailable.map((item) => item.reason).join(' ');
        throw new Error(`No supported browser could be launched. ${reasons}`.trim());
      }
      await this.markStageComplete(scanId, 'browsers');
    }

    if (!stageCompleted(await snapshot(), 'discovery')) {
      await refreshLimits();
      await this.advanceStage(scanId, 'discovery', scale(5), displayScanId);
      await this.discoveryService.execute(scanId, startUrl, stageLimits, async () => {
        const routeCount = await this.prisma.discoveredRoute.count({ where: { scanId } });
        const percent = stageProgress(scale(5), scale(49), routeCount, stageLimits.maxPages);
        await this.persistProgress(scanId, 'discovery', percent);
        if (displayScanId !== scanId) {
          await this.persistProgress(displayScanId, 'discovery', percent);
        }
        await this.scanControl.checkpoint(displayScanId);
      });
      await this.markStageComplete(scanId, 'discovery');
    }

    const browserPlan = readScanBrowserPlan(await snapshot());
    const browsers = browserPlan?.available ?? [readScanBrowser(await snapshot())];
    for (const [index, browser] of browsers.entries()) {
      if (
        browserPlan?.executed.includes(browser) ||
        browserPlan?.failed.some((item) => item.browser === browser)
      ) {
        continue;
      }
      await setActiveScanBrowser(this.prisma, scanId, browser);
      const browserStart = 50 + Math.round((index / Math.max(browsers.length, 1)) * 30);
      const browserEnd = 50 + Math.round(((index + 1) / Math.max(browsers.length, 1)) * 30);
      try {
        if (!stageCompleted(await snapshot(), `browser:${browser}`)) {
          await refreshLimits();
          await this.advanceStage(scanId, 'browser', scale(browserStart), displayScanId);
          await this.browserTestingService.execute(
            scanId,
            new URL(startUrl).origin,
            stageLimits,
            async (completed, total) => {
              const percent = stageProgress(
                scale(browserStart),
                scale(browserStart + Math.round((browserEnd - browserStart) * 0.7)),
                completed,
                total,
              );
              await this.persistProgress(scanId, 'browser', percent);
              if (displayScanId !== scanId) {
                await this.persistProgress(displayScanId, 'browser', percent);
              }
              await this.scanControl.checkpoint(displayScanId);
            },
          );
          await this.markStageComplete(scanId, `browser:${browser}`);
        }

        if (!stageCompleted(await snapshot(), `accessibility:${browser}`)) {
          await refreshLimits();
          await this.advanceStage(scanId, 'accessibility', scale(browserEnd - 2), displayScanId);
          await this.accessibilityTestingService.execute(
            scanId,
            new URL(startUrl).origin,
            stageLimits,
            async (completed, total) => {
              const percent = stageProgress(
                scale(browserEnd - 2),
                scale(browserEnd),
                completed,
                total,
              );
              await this.persistProgress(scanId, 'accessibility', percent);
              if (displayScanId !== scanId) {
                await this.persistProgress(displayScanId, 'accessibility', percent);
              }
              await this.scanControl.checkpoint(displayScanId);
            },
          );
          await this.markStageComplete(scanId, `accessibility:${browser}`);
        }
        await markBrowserExecuted(this.prisma, scanId, browser);
      } catch (error) {
        if (this.isCancellationError(error) || this.scanControl.isCancelled()) {
          throw error;
        }
        const reason =
          error instanceof Error
            ? (error.message.split('\n')[0] ?? 'Browser execution failed.')
            : 'Browser execution failed.';
        await markBrowserFailed(this.prisma, scanId, browser, reason);
      }
    }

    const finishedPlan = readScanBrowserPlan(await snapshot());
    if ((finishedPlan?.executed.length ?? 0) === 0) {
      const reasons = [
        ...new Set(
          [...(finishedPlan?.unavailable ?? []), ...(finishedPlan?.failed ?? [])].map(
            (item) => item.reason,
          ),
        ),
      ].join(' ');
      throw new Error(`No browser completed the scan. ${reasons}`.trim());
    }
    await this.markStageComplete(scanId, 'browser');
    await this.markStageComplete(scanId, 'accessibility');
    await setActiveScanBrowser(this.prisma, scanId, null);

    if (!stageCompleted(await snapshot(), 'comparison')) {
      await this.advanceStage(scanId, 'comparison', scale(84), displayScanId);
      await this.crossBrowserCompare.execute(scanId);
      await this.markStageComplete(scanId, 'comparison');
    }

    if (!stageCompleted(await snapshot(), 'performance')) {
      await refreshLimits();
      await this.advanceStage(scanId, 'performance', scale(85), displayScanId);
      await this.performanceTestingService.execute(
        scanId,
        new URL(startUrl).origin,
        stageLimits,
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
      await refreshLimits();
      await this.advanceStage(scanId, 'api', scale(88), displayScanId);
      await this.apiTestingService.execute(
        scanId,
        {
          ...apiOptions,
          executionTimeoutMs: stageLimits.executionTimeoutMs,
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
      await refreshLimits();
      await this.advanceStage(scanId, 'cross_layer', scale(90), displayScanId);
      await this.crossLayerService.execute(
        scanId,
        stageLimits.executionTimeoutMs,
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
      await refreshLimits();
      await this.advanceStage(scanId, 'security', scale(94), displayScanId);
      await this.securityTestingService.execute(scanId, stageLimits, async (completed, total) => {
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
      await refreshLimits();
      await this.advanceStage(scanId, 'intelligence', scale(95), displayScanId);
      await this.findingsService.execute(
        scanId,
        stageLimits.executionTimeoutMs,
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
      await refreshLimits();
      await this.advanceStage(scanId, 'regression', scale(98), displayScanId);
      await this.regressionTestingService.execute(
        scanId,
        stageLimits.executionTimeoutMs,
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

  private async publicStageLimits(
    scanId: string,
    limits: DiscoveryLimits,
  ): Promise<DiscoveryLimits> {
    if (!isPublicMode()) {
      return limits;
    }
    const scan = await this.prisma.scan.findUnique({
      where: { id: scanId },
      select: { startedAt: true },
    });
    const startedAt = scan?.startedAt?.getTime() ?? Date.now();
    const remaining =
      PUBLIC_SCAN_DURATION_MS - (Date.now() - startedAt - this.scanControl.pausedDurationMs());
    if (remaining <= 0) {
      throw new Error('Scan execution timed out.');
    }
    return {
      ...limits,
      executionTimeoutMs: Math.min(limits.executionTimeoutMs, remaining),
    };
  }
}
