const DEFAULT_MODEL = 'gpt-4.1-mini';

export function readOpenAiApiKey(): string | null {
  const value = process.env.OPENAI_API_KEY?.trim() ?? '';
  return value.length > 0 ? value : null;
}

export function readOpenAiModel(): string {
  const value = process.env.OPENAI_MODEL?.trim() ?? '';
  return value.length > 0 ? value : DEFAULT_MODEL;
}

export function isOpenAiConfigured(): boolean {
  return readOpenAiApiKey() !== null;
}

export function readAiScanBudgetUsd(): number {
  const parsed = Number(process.env.AI_SCAN_BUDGET_USD);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0.05;
}

export function estimateOpenAiCostUsd(
  model: string,
  inputTokens: number,
  outputTokens: number,
): number {
  const rates = pricingFor(model);
  return (inputTokens * rates.input + outputTokens * rates.output) / 1_000_000;
}

function pricingFor(model: string): { input: number; output: number } {
  const normalized = model.toLowerCase();
  if (normalized.includes('gpt-4o-mini')) {
    return { input: 0.15, output: 0.6 };
  }
  if (normalized.includes('gpt-4.1-mini') || normalized.includes('gpt-4.1-nano')) {
    return { input: 0.4, output: 1.6 };
  }
  return { input: 0.4, output: 1.6 };
}
