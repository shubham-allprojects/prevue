import type { AiNetworkEvent } from './ai-scan.types.js';

const SUCCESS_TEXT = /thanks|success|received|submitted|saved/i;

export type ReproductionSignals = {
  actualBehavior: string;
  visibleText: string;
  consoleErrors: string[];
  network: AiNetworkEvent[];
  submittedInvalidValue: boolean;
  blockedDependencies: number;
};

// Decides whether replaying the steps proved the finding.
export function isConfirmedByReproduction(signals: ReproductionSignals): boolean {
  if (signals.submittedInvalidValue && SUCCESS_TEXT.test(signals.visibleText)) {
    return true;
  }
  if (signals.network.some((item) => item.failed && item.blocked !== true)) {
    return true;
  }
  // When Prevue blocked a script or API call, error text and console errors may only reflect that block.
  if (signals.blockedDependencies > 0) {
    return false;
  }
  if (signals.consoleErrors.length > 0) {
    return true;
  }

  const haystack = [
    signals.visibleText,
    ...signals.consoleErrors,
    ...signals.network.map((item) => `${item.url} ${item.status ?? ''}`),
  ]
    .join(' ')
    .toLowerCase();
  const needles = signals.actualBehavior
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 4)
    .slice(0, 6);
  return needles.filter((token) => haystack.includes(token)).length >= Math.min(2, needles.length);
}
