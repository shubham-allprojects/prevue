export type DiscoveryLimits = {
  maxPages: number;
  maxDepth: number;
  navigationTimeoutMs: number;
  executionTimeoutMs: number;
};

const DEFAULT_LIMITS: DiscoveryLimits = {
  maxPages: 20,
  maxDepth: 3,
  navigationTimeoutMs: 10000,
  executionTimeoutMs: 60000,
};

export function resolveDiscoveryLimits(overrides: Partial<DiscoveryLimits> = {}): DiscoveryLimits {
  return {
    maxPages: overrides.maxPages ?? readPositiveInt('DISCOVERY_MAX_PAGES', DEFAULT_LIMITS.maxPages),
    maxDepth:
      overrides.maxDepth ?? readNonNegativeInt('DISCOVERY_MAX_DEPTH', DEFAULT_LIMITS.maxDepth),
    navigationTimeoutMs:
      overrides.navigationTimeoutMs ??
      readPositiveInt('DISCOVERY_NAVIGATION_TIMEOUT_MS', DEFAULT_LIMITS.navigationTimeoutMs),
    executionTimeoutMs:
      overrides.executionTimeoutMs ??
      readPositiveInt('DISCOVERY_EXECUTION_TIMEOUT_MS', DEFAULT_LIMITS.executionTimeoutMs),
  };
}

function readPositiveInt(name: string, fallback: number): number {
  const parsed = Number(process.env[name]);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function readNonNegativeInt(name: string, fallback: number): number {
  const parsed = Number(process.env[name]);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}
