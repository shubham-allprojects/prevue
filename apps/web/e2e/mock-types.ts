export type MockApplication = {
  id: string;
  name: string;
  baseUrl: string;
  apiBaseUrl: string | null;
  createdAt: string;
  updatedAt: string;
};

export type MockScan = {
  id: string;
  applicationId: string;
  applicationUrl: string;
  problemCount: number;
  status: string;
  currentStage: string | null;
  progressPercent: number;
  failureReason: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  restoredAt?: string | null;
  mode: 'standard' | 'ai_advanced';
  retryable?: boolean;
};

export type MockFinding = {
  id: string;
  scanId: string;
  applicationId: string;
  fingerprint: string;
  classification: string;
  module: string;
  source: 'standard' | 'ai';
  severity: string;
  title: string;
  status: string;
  comparison: string | null;
  description: string;
  affectedUrl: string | null;
  expectedBehavior: string;
  actualBehavior: string;
  suggestedFix: string | null;
  rootCause: string | null;
  evidenceNotes: string[];
  reproductionSteps: string[];
  createdAt: string;
  updatedAt: string;
  evidence: Array<{
    id: string;
    type: string;
    relativePath: string;
    sha256: string;
    byteSize: number;
    contentType: string;
    redacted: boolean;
    available: boolean;
  }>;
};

export type MockRecycledScan = MockScan & {
  deletedAt: string;
  purgeAfter: string;
  restorable: boolean;
};

export type JsonBody = Record<string, unknown> | unknown[] | null;

export type MockResponse = {
  status: number;
  contentType: string;
  body: string;
};

export type MockConfig = {
  delayMs?: number;
  failScansList?: boolean;
  failScanStatus?: boolean;
  failFindings?: boolean;
  failRecycleBin?: boolean;
  /** Replaces the Recycle Bin contents with this many scans. */
  recycledCount?: number;
};
