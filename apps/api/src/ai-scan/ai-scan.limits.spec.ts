import { estimateOpenAiCostUsd } from '../openai/openai-config.js';
import { resolveAiScanLimits } from './ai-scan.limits.js';

describe('AI scan limits and cost', () => {
  it('uses a small default per-scan budget suitable for a $3 monthly target', () => {
    const limits = resolveAiScanLimits();
    expect(limits.budgetUsd).toBeGreaterThan(0);
    expect(limits.budgetUsd).toBeLessThanOrEqual(0.06);
    expect(limits.maxAiCalls).toBeLessThanOrEqual(8);
  });

  it('estimates cost from actual token counts', () => {
    const cost = estimateOpenAiCostUsd('gpt-4.1-mini', 10_000, 2_000);
    expect(cost).toBeCloseTo(0.0072, 4);
  });
});
