import { microsToUsd } from '../ai-scan/ai-money.js';
import { parseScanMode } from '../ai-scan/ai-scan.types.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { readScanBrowserPlan } from '../browser/scan-browser.js';
import { readPerformanceSummary } from '../performance/native-metrics.js';
import { readCheckpoint } from './scan-orchestration.js';
import { estimateRemainingSeconds, historyFromCompletedScans } from './scan-remaining-time.js';
import type { ScanSummary } from './scan-types.js';

export function toScanSummary(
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
    health?: ScanSummary['health'];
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
    ...(extra?.health !== undefined ? { health: extra.health } : {}),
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
    browsers: readScanBrowserPlan(scan.configSnapshot ?? ''),
    performance: readPerformanceSummary(scan.configSnapshot ?? ''),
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

export async function withRemainingEstimate(
  prisma: PrismaService,
  summary: ScanSummary,
  scan: {
    id: string;
    targetApplicationId: string;
    status: string;
    progressPercent: number;
    startedAt: Date | null;
    configSnapshot?: string;
  },
  pausedMs: number,
): Promise<ScanSummary> {
  if (scan.status !== 'running' && scan.status !== 'paused') {
    return { ...summary, estimatedRemainingSeconds: null };
  }

  const completed = await prisma.scan.findMany({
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
