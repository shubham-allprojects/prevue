export type ApiLimits = {
  requestTimeoutMs: number;
  maxResponseBytes: number;
};

const DEFAULT_LIMITS: ApiLimits = {
  requestTimeoutMs: 10000,
  maxResponseBytes: 1_000_000,
};

export function resolveApiLimits(): ApiLimits {
  return {
    requestTimeoutMs: readPositiveInt('API_REQUEST_TIMEOUT_MS', DEFAULT_LIMITS.requestTimeoutMs),
    maxResponseBytes: readPositiveInt('API_MAX_RESPONSE_BYTES', DEFAULT_LIMITS.maxResponseBytes),
  };
}

function readPositiveInt(name: string, fallback: number): number {
  const parsed = Number(process.env[name]);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}
