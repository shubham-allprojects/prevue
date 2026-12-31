import { parseScanMode, type ScanMode } from '../ai-scan/ai-scan.types.js';

export const STANDARD_SCAN_STAGES = [
  'discovery',
  'browser',
  'accessibility',
  'performance',
  'api',
  'cross_layer',
  'security',
  'intelligence',
  'regression',
] as const;

export type StandardScanStage = (typeof STANDARD_SCAN_STAGES)[number];

export type ScanCheckpoint = {
  completedStages: string[];
  lastCheckpoint: string | null;
  retryCount: number;
  reusedStandardScan: boolean;
  standardScanId: string | null;
};

const DEFAULT_FRESHNESS_MS = 24 * 60 * 60 * 1000;

export function readStandardScanFreshnessMs(): number {
  const parsed = Number(process.env.STANDARD_SCAN_FRESHNESS_MS);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_FRESHNESS_MS;
}

export function isFreshCompletedStandardScan(input: {
  status: string;
  deletedAt: Date | null;
  finishedAt: Date | null;
  failureReason: string | null;
  configSnapshot: string;
  now?: number;
  freshnessMs?: number;
}): boolean {
  if (input.deletedAt !== null || input.status !== 'completed' || input.finishedAt === null) {
    return false;
  }
  if (parseScanMode(input.configSnapshot) !== 'standard') {
    return false;
  }
  const finishedAt = input.finishedAt.getTime();
  const now = input.now ?? Date.now();
  const freshnessMs = input.freshnessMs ?? readStandardScanFreshnessMs();
  return now - finishedAt <= freshnessMs;
}

export function readCheckpoint(configSnapshot: string): ScanCheckpoint {
  try {
    const parsed = JSON.parse(configSnapshot) as Partial<ScanCheckpoint> & { mode?: ScanMode };
    return {
      completedStages: Array.isArray(parsed.completedStages)
        ? parsed.completedStages.filter((stage): stage is string => typeof stage === 'string')
        : [],
      lastCheckpoint: typeof parsed.lastCheckpoint === 'string' ? parsed.lastCheckpoint : null,
      retryCount: typeof parsed.retryCount === 'number' ? parsed.retryCount : 0,
      reusedStandardScan: parsed.reusedStandardScan === true,
      standardScanId: typeof parsed.standardScanId === 'string' ? parsed.standardScanId : null,
    };
  } catch {
    return {
      completedStages: [],
      lastCheckpoint: null,
      retryCount: 0,
      reusedStandardScan: false,
      standardScanId: null,
    };
  }
}

export function writeCheckpoint(configSnapshot: string, patch: Partial<ScanCheckpoint>): string {
  let current: Record<string, unknown>;
  try {
    current = JSON.parse(configSnapshot) as Record<string, unknown>;
  } catch {
    current = {};
  }
  const checkpoint = { ...readCheckpoint(configSnapshot), ...patch };
  return JSON.stringify({ ...current, ...checkpoint });
}

export function stageCompleted(configSnapshot: string, stage: string): boolean {
  return readCheckpoint(configSnapshot).completedStages.includes(stage);
}
