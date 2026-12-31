export type AiScanLimits = {
  maxPages: number;
  maxInteractions: number;
  maxAiCalls: number;
  maxFindings: number;
  observationChars: number;
  maxOutputTokens: number;
  budgetUsd: number;
};

export function resolveAiScanLimits(): AiScanLimits {
  return {
    maxPages: readPositiveInt('AI_SCAN_MAX_PAGES', 4),
    maxInteractions: readPositiveInt('AI_SCAN_MAX_INTERACTIONS', 12),
    maxAiCalls: readPositiveInt('AI_SCAN_MAX_CALLS', 8),
    maxFindings: readPositiveInt('AI_SCAN_MAX_FINDINGS', 6),
    observationChars: readPositiveInt('AI_SCAN_OBSERVATION_CHARS', 1800),
    maxOutputTokens: readPositiveInt('AI_SCAN_MAX_OUTPUT_TOKENS', 500),
    budgetUsd: readPositiveFloat('AI_SCAN_BUDGET_USD', 0.05),
  };
}

function readPositiveInt(name: string, fallback: number): number {
  const parsed = Number(process.env[name]);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function readPositiveFloat(name: string, fallback: number): number {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
