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
  routes: Array<{
    id: string;
    url: string;
    httpStatus: number | null;
    title: string | null;
    discoverySource: string;
  }>;
  testResults: Array<{
    id: string;
    checkId: string;
    target: string;
    outcome: string;
  }>;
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
  rootCause: string | null;
  createdAt: string;
  updatedAt: string;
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
  verdict: string;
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
