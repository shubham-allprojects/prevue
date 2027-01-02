import type { FindingFixHint } from './finding-fix-hints.js';

export type FindingResponse = {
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
  probableRootCause: string;
  suggestedFix: string | null;
  rootCause: string | null;
  evidenceNotes: string[];
  assumptions: string[];
  reproductionSteps: string[];
  fixHint?: FindingFixHint;
  groupKey?: string;
  occurrenceCount?: number;
  affectedUrls?: string[];
  occurrenceIds?: string[];
  occurrences?: Array<{
    id: string;
    title: string;
    affectedUrl: string | null;
    reproductionSteps: string[];
    actualBehavior: string;
    evidence: FindingResponse['evidence'];
  }>;
  createdAt: Date;
  updatedAt: Date;
  evidence: Array<{
    id: string;
    type: string;
    relativePath: string;
    sha256: string;
    byteSize: number;
    contentType: string;
    redacted: boolean;
    createdAt: Date;
    available: boolean;
    fileUrl: string;
  }>;
};

export type FindingFilterOptions = {
  severities: string[];
  statuses: string[];
  modules: string[];
};

export type FindingSummaryResponse = {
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
  affectedUrl: string | null;
  groupKey?: string;
  occurrenceCount?: number;
  affectedUrls?: string[];
  occurrenceIds?: string[];
  createdAt: Date;
  updatedAt: Date;
};

export type FindingReadContext = {
  evidenceByScan: Map<
    string,
    Array<{
      id: string;
      type: string;
      relativePath: string;
      sha256: string;
      byteSize: number;
      contentType: string;
      redacted: boolean;
      createdAt: Date;
    }>
  >;
  discoveredUrlByKey: Map<string, string | null>;
  jsonByPath: Map<string, Record<string, unknown> | null>;
  availableByPath: Map<string, boolean>;
};

export type EvidenceRow = {
  id: string;
  type: string;
  relativePath: string;
  sha256: string;
  byteSize: number;
  contentType: string;
  redacted: boolean;
  createdAt: Date;
};
