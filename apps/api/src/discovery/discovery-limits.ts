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
  executionTimeoutMs: 300000,
};

const MAX_LIMITS: DiscoveryLimits = {
  maxPages: 100,
  maxDepth: 10,
  navigationTimeoutMs: 60000,
  executionTimeoutMs: 300000,
};

export function resolveDiscoveryLimits(overrides: Partial<DiscoveryLimits> = {}): DiscoveryLimits {
  return {
    maxPages: clamp(
      overrides.maxPages ?? readPositiveInt('DISCOVERY_MAX_PAGES', DEFAULT_LIMITS.maxPages),
      1,
      MAX_LIMITS.maxPages,
    ),
    maxDepth: clamp(
      overrides.maxDepth ?? readNonNegativeInt('DISCOVERY_MAX_DEPTH', DEFAULT_LIMITS.maxDepth),
      0,
      MAX_LIMITS.maxDepth,
    ),
    navigationTimeoutMs: clamp(
      overrides.navigationTimeoutMs ??
        readPositiveInt('DISCOVERY_NAVIGATION_TIMEOUT_MS', DEFAULT_LIMITS.navigationTimeoutMs),
      1000,
      MAX_LIMITS.navigationTimeoutMs,
    ),
    executionTimeoutMs: clamp(
      overrides.executionTimeoutMs ??
        readPositiveInt('DISCOVERY_EXECUTION_TIMEOUT_MS', DEFAULT_LIMITS.executionTimeoutMs),
      5000,
      MAX_LIMITS.executionTimeoutMs,
    ),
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

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
