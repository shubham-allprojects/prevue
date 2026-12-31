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
  status: string;
  currentStage: string | null;
  progressPercent: number;
  failureReason: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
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

export type Finding = {
  id: string;
  scanId: string;
  applicationId: string;
  fingerprint: string;
  classification: string;
  module: string;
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

export type FindingAnalysis = {
  findingId: string;
  model: string;
  explanation: string;
  probableCause: string;
  suggestedFix: string;
  improvements: string[];
  hypothesis: true;
  createdAt: string;
  updatedAt: string;
};

export type ScanAnalysis = {
  scanId: string;
  analyzed: number;
  reused: number;
  failed: number;
  results: FindingAnalysis[];
};

export type ReadinessVerdict = 'ready' | 'ready_with_warnings' | 'not_ready';

export type ReportModule = {
  id: string;
  status: 'completed' | 'partial' | 'not_run';
  checks: {
    total: number;
    passed: number;
    failed: number;
    potential: number;
    untested: number;
  };
};

export type ScanReport = {
  scanId: string;
  applicationId: string;
  scanStatus: string;
  failureReason?: string | null;
  verdict: string;
  generatedAt?: string;
  counts: {
    findings: number;
    openFindings: number;
    introduced: number;
  };
  modules: ReportModule[];
  readiness: {
    verdict: ReadinessVerdict;
    blockers: string[];
    warnings: string[];
  };
};
