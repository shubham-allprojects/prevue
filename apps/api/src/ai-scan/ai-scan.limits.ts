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
    maxPages: clampInt(readPositiveInt('AI_SCAN_MAX_PAGES', 4), 20),
    maxInteractions: clampInt(readPositiveInt('AI_SCAN_MAX_INTERACTIONS', 12), 50),
    maxAiCalls: clampInt(readPositiveInt('AI_SCAN_MAX_CALLS', 8), 20),
    maxFindings: clampInt(readPositiveInt('AI_SCAN_MAX_FINDINGS', 6), 20),
    observationChars: clampInt(readPositiveInt('AI_SCAN_OBSERVATION_CHARS', 1800), 8000),
    maxOutputTokens: clampInt(readPositiveInt('AI_SCAN_MAX_OUTPUT_TOKENS', 500), 2000),
    budgetUsd: Math.min(readPositiveFloat('AI_SCAN_BUDGET_USD', 0.05), 1),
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

function clampInt(value: number, max: number): number {
  return Math.min(max, value);
}
