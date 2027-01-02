import type { FindingFixHint } from '../findings/finding-fix-hints.js';
import type { RegressionSummary } from '../regression/regression.service.js';
import type { ScanHealthSummary } from '../scans/scan-health.js';
import type { CheckCounts, ReadinessAssessment } from './readiness.js';

export type ReportModuleId =
  | 'discovery'
  | 'browser'
  | 'api'
  | 'cross_layer'
  | 'accessibility'
  | 'performance'
  | 'security'
  | 'regression';

export type ReportFinding = {
  id?: string;
  fingerprint: string;
  title: string;
  description?: string;
  severity: string;
  classification: string;
  status: string;
  comparison: string | null;
  module: string;
  source?: string;
  affectedUrl?: string | null;
  expectedBehavior?: string;
  actualBehavior?: string;
  probableRootCause?: string;
  suggestedFix?: string | null;
  assumptions?: string[];
  evidenceNotes?: string[];
  reproductionSteps: string[];
  occurrenceCount?: number;
  affectedUrls?: string[];
  occurrences?: Array<{
    id: string;
    title: string;
    affectedUrl: string | null;
    reproductionSteps: string[];
    actualBehavior?: string;
  }>;
  fixHint?: FindingFixHint;
  evidence: Array<{
    id: string;
    type: string;
    relativePath: string;
    sha256: string;
    contentType?: string;
    available?: boolean;
    fileUrl?: string;
  }>;
  aiAnalysis?: {
    explanation: string;
    probableCause: string;
    suggestedFix: string;
    improvements: string[];
    hypothesis: true;
    model: string;
  };
};

export type ReportExecutiveSummary = {
  statement: string;
  applicationName: string;
  applicationUrl: string;
  openFindings: number;
  confirmedDefects: number;
  untestedChecks: number;
};

export type ScanReportResponse = {
  scanId: string;
  applicationId: string;
  applicationName?: string;
  applicationUrl?: string;
  scanStatus: string;
  browser?: string;
  failureReason: string | null;
  health?: ScanHealthSummary;
  verdict: string;
  generatedAt: string;
  handoffVersion?: number;
  executiveSummary?: ReportExecutiveSummary;
  counts: {
    routes: number;
    elements: number;
    testResults: number;
    findings: number;
    openFindings: number;
    introduced: number;
    persistent: number;
    resolved: number;
    reopened: number;
    regressions: number;
    expectedChanges: number;
  };
  checks: CheckCounts;
  modules: Array<{
    id: ReportModuleId;
    status: 'completed' | 'partial' | 'not_run';
    checks: CheckCounts;
    untested: Array<{ checkId: string; target: string; outcome: string }>;
  }>;
  findings: ReportFinding[];
  findingsBySeverity: Record<string, ReportFinding[]>;
  findingsByClassification: Record<string, ReportFinding[]>;
  coverage: {
    routes: number;
    elements: number;
    maxPages: number;
    maxDepth: number;
    coverageLimited: boolean;
    uncoveredRoutes: string[];
    untestedElements: string[];
    untestedAreas: string[];
  };
  regressionCounts: {
    introduced: number;
    persistent: number;
    resolved: number;
    reopened: number;
  };
  regression: RegressionSummary | null;
  readiness: ReadinessAssessment;
};
