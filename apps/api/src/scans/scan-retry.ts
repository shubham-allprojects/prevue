export type RetryableFailure = {
  retryable: boolean;
  retryAfterMs: number | null;
};

const MAX_AUTOMATIC_RETRIES = 3;

export function maxAutomaticRetries(): number {
  return MAX_AUTOMATIC_RETRIES;
}

export function classifyRetryableFailure(error: unknown): RetryableFailure {
  const status = readNumber(error, 'status');
  const code =
    `${readString(error, 'code')} ${readString(error, 'name')} ${readString(error, 'message')}`.toLowerCase();
  if (
    code.includes('insufficient_quota') ||
    code.includes('openai_quota') ||
    code.includes('billing') ||
    code.includes('invalid_api_key') ||
    code.includes('openai_auth') ||
    code.includes('openai_model') ||
    status === 401 ||
    status === 400 ||
    status === 404
  ) {
    return { retryable: false, retryAfterMs: null };
  }
  const retryAfterMs = readRetryAfterMs(error);
  if (
    status === 408 ||
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    code.includes('timeout') ||
    code.includes('timed out') ||
    code.includes('econnreset') ||
    code.includes('econnrefused') ||
    code.includes('enotfound') ||
    code.includes('err_connection_refused') ||
    code.includes('err_connection_reset') ||
    code.includes('err_connection_closed') ||
    code.includes('err_connection_aborted') ||
    code.includes('err_connection_timed_out') ||
    code.includes('err_empty_response') ||
    code.includes('err_timed_out') ||
    code.includes('err_network') ||
    code.includes('err_internet_disconnected') ||
    code.includes('err_failed') ||
    code.includes('err_proxy_connection_failed') ||
    code.includes('err_tunnel_connection_failed') ||
    code.includes('err_socks_connection_failed') ||
    code.includes('econnaborted') ||
    code.includes('network') ||
    code.includes('openai_network') ||
    code.includes('openai_rate_limit') ||
    code.includes('openai_service')
  ) {
    return { retryable: true, retryAfterMs };
  }
  return { retryable: false, retryAfterMs: null };
}

export function shouldRethrowTransientFailure(error: unknown): boolean {
  return classifyRetryableFailure(error).retryable;
}

export function retryDelayMs(attempt: number, retryAfterMs: number | null): number {
  if (retryAfterMs !== null && retryAfterMs > 0) {
    return Math.min(retryAfterMs, 15_000);
  }
  const base = Math.min(1000 * 2 ** attempt, 8000);
  const jitter = Math.floor(Math.random() * 250);
  return base + jitter;
}

export async function withBoundedRetry<T>(
  work: () => Promise<T>,
  options?: { retries?: number; isCancelled?: () => boolean },
): Promise<T> {
  const retries = options?.retries ?? MAX_AUTOMATIC_RETRIES;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    if (options?.isCancelled?.()) {
      throw lastError instanceof Error ? lastError : new Error('Scan was cancelled.');
    }
    try {
      return await work();
    } catch (error) {
      lastError = error;
      const classified = classifyRetryableFailure(error);
      if (!classified.retryable || attempt === retries) {
        throw error;
      }
      await delay(retryDelayMs(attempt, classified.retryAfterMs));
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Retry attempts were exhausted.');
}

function readRetryAfterMs(error: unknown): number | null {
  if (typeof error !== 'object' || error === null) {
    return null;
  }
  const headers = (error as { headers?: Record<string, unknown> }).headers;
  const raw = headers?.['retry-after'] ?? headers?.['Retry-After'];
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw * 1000;
  }
  if (typeof raw === 'string' && raw.trim().length > 0) {
    const seconds = Number(raw);
    return Number.isFinite(seconds) ? seconds * 1000 : null;
  }
  return null;
}

function readString(error: unknown, key: string): string {
  if (typeof error !== 'object' || error === null || !(key in error)) {
    return '';
  }
  const value = (error as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : '';
}

function readNumber(error: unknown, key: string): number | null {
  if (typeof error !== 'object' || error === null || !(key in error)) {
    return null;
  }
  const value = (error as Record<string, unknown>)[key];
  return typeof value === 'number' ? value : null;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
