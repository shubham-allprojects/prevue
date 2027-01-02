import type { ScanMode } from '../ai-scan/ai-scan.types.js';
import type { DiscoveryLimits } from '../discovery/discovery-limits.js';
import type { ScanHealthSummary } from './scan-health.js';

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
  hasActiveScan?: boolean;
  estimatedRemainingSeconds?: number | null;
  health?: ScanHealthSummary | null;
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
    routeId: string;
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
