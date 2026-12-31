export type FindingAnalysisResponse = {
  findingId: string;
  model: string;
  explanation: string;
  probableCause: string;
  suggestedFix: string;
  improvements: string[];
  hypothesis: true;
  createdAt: Date;
  updatedAt: Date;
};

export type ScanAnalysisResponse = {
  scanId: string;
  analyzed: number;
  reused: number;
  failed: number;
  results: FindingAnalysisResponse[];
};
