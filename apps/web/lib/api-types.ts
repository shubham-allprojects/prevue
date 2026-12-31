export type Application = {
  id: string;
  name: string;
  baseUrl: string;
  apiBaseUrl: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ScanSummary = {
  id: string;
  applicationId: string;
  applicationUrl?: string;
  problemCount?: number;
  status: string;
  currentStage: string | null;
  progressPercent: number;
  failureReason: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  mode?: 'standard' | 'ai_advanced';
  standardScanId?: string | null;
  reusedStandardScan?: boolean;
  retryable?: boolean;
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

export type PaginatedResult<T> = {
  items: T[];
  page: number;
  limit: number;
  total: number;
};

export type PaginatedScans = PaginatedResult<ScanSummary> & {
  hasActiveScan: boolean;
};

export type RecycledScanSummary = ScanSummary & {
  deletedAt: string;
  purgeAfter: string;
  restorable?: boolean;
};

export type ScanDetails = ScanSummary & {
  limits?: {
    maxPages: number;
    maxDepth: number;
    navigationTimeoutMs: number;
    executionTimeoutMs: number;
  };
  routes: Array<{
    id: string;
    url: string;
    httpStatus: number | null;
    title: string | null;
    discoverySource: string;
  }>;
  elements?: Array<{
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

export type FindingEvidence = {
  id: string;
  type: string;
  relativePath: string;
  sha256: string;
  byteSize: number;
  contentType: string;
  redacted: boolean;
  createdAt?: string;
  available?: boolean;
  fileUrl?: string;
};

export type FindingFilterOptions = {
  severities: string[];
  statuses: string[];
  modules: string[];
};

export type Finding = {
  id: string;
  scanId: string;
  applicationId: string;
  fingerprint: string;
  classification: string;
  module: string;
  source?: 'standard' | 'ai';
  severity: string;
  title: string;
  status: string;
  comparison: string | null;
  description?: string;
  affectedUrl?: string | null;
  expectedBehavior?: string;
  actualBehavior?: string;
  probableRootCause?: string;
  suggestedFix?: string | null;
  rootCause: string | null;
  evidenceNotes?: string[];
  assumptions?: string[];
  reproductionSteps?: string[];
  createdAt: string;
  updatedAt: string;
  evidence?: FindingEvidence[];
};
