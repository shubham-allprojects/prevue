export type ApiLimits = {
  requestTimeoutMs: number;
  maxResponseBytes: number;
};

const DEFAULT_LIMITS: ApiLimits = {
  requestTimeoutMs: 10000,
  maxResponseBytes: 1_000_000,
};

const MAX_LIMITS: ApiLimits = {
  requestTimeoutMs: 60000,
  maxResponseBytes: 10_000_000,
};

export function resolveApiLimits(): ApiLimits {
  return {
    requestTimeoutMs: clamp(
      readPositiveInt('API_REQUEST_TIMEOUT_MS', DEFAULT_LIMITS.requestTimeoutMs),
      1,
      MAX_LIMITS.requestTimeoutMs,
    ),
    maxResponseBytes: clamp(
      readPositiveInt('API_MAX_RESPONSE_BYTES', DEFAULT_LIMITS.maxResponseBytes),
      1,
      MAX_LIMITS.maxResponseBytes,
    ),
  };
}

function readPositiveInt(name: string, fallback: number): number {
  const parsed = Number(process.env[name]);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
