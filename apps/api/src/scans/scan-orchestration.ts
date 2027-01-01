import { parseScanMode, type ScanMode } from '../ai-scan/ai-scan.types.js';
import { normalizeComparableTargetUrl } from '../applications/target-url.js';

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

export type AiExplorationCheckpoint = {
  formProbeCompleted: boolean;
  visited: string[];
  recorded: Array<{
    action: string;
    elementId?: string;
    elementName?: string;
    url?: string;
    valueKind?: string;
    value?: string;
  }>;
  testsExecuted: number;
  pagesExplored: number;
  scriptedStep: number;
  lastAction: string | null;
  currentPlan: string | null;
};

export type ScanCheckpoint = {
  completedStages: string[];
  lastCheckpoint: string | null;
  retryCount: number;
  reusedStandardScan: boolean;
  standardScanId: string | null;
  completedPages: Record<string, string[]>;
  discoveryLinks: Record<string, string[]>;
  aiExploration: AiExplorationCheckpoint | null;
};

const DEFAULT_FRESHNESS_MS = 24 * 60 * 60 * 1000;

export function readStandardScanFreshnessMs(): number {
  const parsed = Number(process.env.STANDARD_SCAN_FRESHNESS_MS);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_FRESHNESS_MS;
}

export type ReusableStandardScanCandidate = {
  id: string;
  status: string;
  deletedAt: Date | null;
  finishedAt: Date | null;
  failureReason: string | null;
  configSnapshot: string;
};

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

export function selectReusableStandardScan<T extends ReusableStandardScanCandidate>(
  candidates: readonly T[],
  startUrl: string,
  now?: number,
  freshnessMs?: number,
): T | null {
  const normalizedStartUrl = comparableScanUrl(startUrl);
  const eligible = candidates.filter(
    (scan) =>
      isFreshCompletedStandardScan({ ...scan, now, freshnessMs }) &&
      scanMatchesNormalizedUrl(scan.configSnapshot, normalizedStartUrl),
  );
  eligible.sort((left, right) => completionTimestamp(right) - completionTimestamp(left));
  return eligible[0] ?? null;
}

function completionTimestamp(scan: ReusableStandardScanCandidate): number {
  return scan.finishedAt?.getTime() ?? 0;
}

function scanMatchesNormalizedUrl(configSnapshot: string, startUrl: string): boolean {
  try {
    const parsed = JSON.parse(configSnapshot) as { baseUrl?: unknown };
    if (typeof parsed.baseUrl !== 'string' || parsed.baseUrl.trim() === '') {
      return true;
    }
    return comparableScanUrl(parsed.baseUrl) === startUrl;
  } catch {
    return true;
  }
}

function comparableScanUrl(value: string): string {
  return normalizeComparableTargetUrl(value) ?? value.trim();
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
      completedPages: readCompletedPages(parsed.completedPages),
      discoveryLinks: readDiscoveryLinks(parsed.discoveryLinks),
      aiExploration: readAiExploration(parsed.aiExploration),
    };
  } catch {
    return {
      completedStages: [],
      lastCheckpoint: null,
      retryCount: 0,
      reusedStandardScan: false,
      standardScanId: null,
      completedPages: {},
      discoveryLinks: {},
      aiExploration: null,
    };
  }
}

export function completedPagesFor(configSnapshot: string, stage: string): string[] {
  return readCheckpoint(configSnapshot).completedPages[stage] ?? [];
}

export function withCompletedPage(
  configSnapshot: string,
  stage: string,
  url: string,
): ScanCheckpoint['completedPages'] {
  const current = readCheckpoint(configSnapshot).completedPages;
  const pages = current[stage] ?? [];
  return {
    ...current,
    [stage]: pages.includes(url) ? pages : [...pages, url],
  };
}

function readCompletedPages(value: unknown): Record<string, string[]> {
  if (typeof value !== 'object' || value === null) {
    return {};
  }
  const result: Record<string, string[]> = {};
  for (const [stage, pages] of Object.entries(value as Record<string, unknown>)) {
    if (Array.isArray(pages)) {
      result[stage] = pages.filter((page): page is string => typeof page === 'string');
    }
  }
  return result;
}

function readDiscoveryLinks(value: unknown): Record<string, string[]> {
  if (typeof value !== 'object' || value === null) {
    return {};
  }
  const result: Record<string, string[]> = {};
  for (const [url, links] of Object.entries(value as Record<string, unknown>)) {
    if (Array.isArray(links)) {
      result[url] = links.filter((link): link is string => typeof link === 'string');
    }
  }
  return result;
}

function readAiExploration(value: unknown): AiExplorationCheckpoint | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const parsed = value as Partial<AiExplorationCheckpoint>;
  return {
    formProbeCompleted: parsed.formProbeCompleted === true,
    visited: Array.isArray(parsed.visited)
      ? parsed.visited.filter((item): item is string => typeof item === 'string')
      : [],
    recorded: Array.isArray(parsed.recorded)
      ? parsed.recorded.filter((item) => typeof item === 'object' && item !== null)
      : [],
    testsExecuted: typeof parsed.testsExecuted === 'number' ? parsed.testsExecuted : 0,
    pagesExplored: typeof parsed.pagesExplored === 'number' ? parsed.pagesExplored : 0,
    scriptedStep: typeof parsed.scriptedStep === 'number' ? parsed.scriptedStep : 0,
    lastAction: typeof parsed.lastAction === 'string' ? parsed.lastAction : null,
    currentPlan: typeof parsed.currentPlan === 'string' ? parsed.currentPlan : null,
  };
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
