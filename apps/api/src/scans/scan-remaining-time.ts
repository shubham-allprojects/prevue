import { parseScanMode, type ScanMode } from '../ai-scan/ai-scan.types.js';

export type RemainingTimeHistoryScan = {
  applicationId: string;
  mode: ScanMode;
  durationMs: number;
};

export type RemainingTimeEstimateInput = {
  status: string;
  progressPercent: number;
  startedAt: Date | string | null;
  pausedMs: number;
  applicationId: string;
  mode: ScanMode;
  history: RemainingTimeHistoryScan[];
  nowMs?: number;
};

const MIN_PROGRESS_FOR_RATE = 10;
const MIN_ELAPSED_FOR_RATE_MS = 3_000;
const MIN_REMAINING_MS = 1_000;
const SAFETY_BUFFER_MS = 120_000;
const HIGH_VARIANCE_RATIO = 4;
const MAX_ELAPSED_WITHOUT_RATE = 1.75;

export function completedScanDurationMs(
  startedAt: Date | string | null,
  finishedAt: Date | string | null,
): number | null {
  if (startedAt === null || finishedAt === null) {
    return null;
  }
  const startMs = new Date(startedAt).getTime();
  const finishMs = new Date(finishedAt).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(finishMs)) {
    return null;
  }
  const durationMs = finishMs - startMs;
  return durationMs > 0 ? durationMs : null;
}

export function historyFromCompletedScans(
  scans: Array<{
    targetApplicationId: string;
    startedAt: Date | string | null;
    finishedAt: Date | string | null;
    configSnapshot: string;
  }>,
): RemainingTimeHistoryScan[] {
  const history: RemainingTimeHistoryScan[] = [];
  for (const scan of scans) {
    const durationMs = completedScanDurationMs(scan.startedAt, scan.finishedAt);
    if (durationMs === null) {
      continue;
    }
    history.push({
      applicationId: scan.targetApplicationId,
      mode: parseScanMode(scan.configSnapshot),
      durationMs,
    });
  }
  return history;
}

export function estimateRemainingMs(input: RemainingTimeEstimateInput): number | null {
  if (input.status !== 'running' && input.status !== 'paused') {
    return null;
  }
  if (input.startedAt === null) {
    return null;
  }

  const startedAtMs = new Date(input.startedAt).getTime();
  if (!Number.isFinite(startedAtMs)) {
    return null;
  }

  const nowMs = input.nowMs ?? Date.now();
  const pausedMs = Number.isFinite(input.pausedMs) ? Math.max(0, input.pausedMs) : 0;
  const elapsedMs = Math.max(0, nowMs - startedAtMs - pausedMs);
  const progress = clampProgress(input.progressPercent);

  const sameType = input.history.filter(
    (entry) =>
      entry.mode === input.mode && Number.isFinite(entry.durationMs) && entry.durationMs > 0,
  );
  if (sameType.length === 0) {
    return null;
  }

  const sameApplication = sameType.filter((entry) => entry.applicationId === input.applicationId);
  const sample = sameApplication.length > 0 ? sameApplication : sameType;
  const durations = sample.map((entry) => entry.durationMs).sort((left, right) => left - right);
  const medianMs = median(durations);
  if (medianMs === null) {
    return null;
  }

  const historicalRemainingMs = medianMs - elapsedMs;
  const rateRemainingMs = progressRateRemainingMs(progress, elapsedMs);
  const highVariance =
    durations.length >= 3 && durations[durations.length - 1]! > durations[0]! * HIGH_VARIANCE_RATIO;

  let remainingMs: number | null = null;
  if (rateRemainingMs !== null && historicalRemainingMs > 0) {
    const progressWeight = Math.min(0.85, progress / 100);
    remainingMs = progressWeight * rateRemainingMs + (1 - progressWeight) * historicalRemainingMs;
  } else if (rateRemainingMs !== null && (!highVariance || progress >= 25)) {
    remainingMs = rateRemainingMs;
  } else if (
    historicalRemainingMs > 0 &&
    elapsedMs <= medianMs * MAX_ELAPSED_WITHOUT_RATE &&
    (!highVariance || progress >= MIN_PROGRESS_FOR_RATE)
  ) {
    remainingMs = historicalRemainingMs;
  }

  if (remainingMs === null || !Number.isFinite(remainingMs) || remainingMs < 0) {
    return null;
  }

  // Keep a short cushion so the countdown stays above zero while work continues.
  const bufferedMs = remainingMs + SAFETY_BUFFER_MS;
  if (bufferedMs < MIN_REMAINING_MS) {
    return null;
  }
  return bufferedMs;
}

export function estimateRemainingSeconds(input: RemainingTimeEstimateInput): number | null {
  const remainingMs = estimateRemainingMs(input);
  if (remainingMs === null) {
    return null;
  }
  return Math.max(1, Math.ceil(remainingMs / 1000));
}

function progressRateRemainingMs(progress: number, elapsedMs: number): number | null {
  if (progress < MIN_PROGRESS_FOR_RATE || progress >= 100 || elapsedMs < MIN_ELAPSED_FOR_RATE_MS) {
    return null;
  }
  return elapsedMs * ((100 - progress) / progress);
}

function clampProgress(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(99, value));
}

function median(sortedValues: number[]): number | null {
  if (sortedValues.length === 0) {
    return null;
  }
  const middle = Math.floor(sortedValues.length / 2);
  if (sortedValues.length % 2 === 1) {
    return sortedValues[middle] ?? null;
  }
  const left = sortedValues[middle - 1];
  const right = sortedValues[middle];
  if (left === undefined || right === undefined) {
    return null;
  }
  return (left + right) / 2;
}
