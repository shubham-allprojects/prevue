import { safeHttpGet } from '../applications/safe-http.js';
import {
  normalizeAndValidateTargetUrl,
  TargetUrlValidationError,
} from '../applications/target-url.js';
import type { ApiLimits } from './api-limits.js';

export type SafeFetchResult = {
  url: string;
  status: number;
  contentType: string | null;
  durationMs: number;
  body: string;
  truncated: boolean;
};

export async function assertAllowedApiUrl(
  url: string,
  allowedOrigins: Set<string>,
): Promise<string> {
  const normalized = await normalizeAndValidateTargetUrl(url);
  const origin = new URL(normalized).origin;
  if (!allowedOrigins.has(origin)) {
    throw new TargetUrlValidationError('URL is outside the authorized API destinations.');
  }
  return normalized;
}

const MAX_REDIRECTS = 5;

export async function safeGet(
  url: string,
  allowedOrigins: Set<string>,
  limits: ApiLimits,
  redirectCount = 0,
): Promise<SafeFetchResult> {
  const normalized = await assertAllowedApiUrl(url, allowedOrigins);
  const startedAt = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), limits.requestTimeoutMs);

  try {
    const response = await safeHttpGet(normalized, {
      signal: controller.signal,
      headers: { accept: 'application/json, text/plain, */*' },
      maxBytes: limits.maxResponseBytes,
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.location ?? null;
      if (location === null) {
        throw new Error('Redirect response did not include a location.');
      }
      if (redirectCount >= MAX_REDIRECTS) {
        throw new Error('API request exceeded the redirect limit.');
      }
      const redirected = new URL(location, normalized).toString();
      return safeGet(redirected, allowedOrigins, limits, redirectCount + 1);
    }

    const contentType = response.headers['content-type'] ?? null;
    const buffer = response.body;
    const truncated = buffer.byteLength > limits.maxResponseBytes;
    const body = buffer.subarray(0, limits.maxResponseBytes).toString('utf8');

    return {
      url: normalized,
      status: response.status,
      contentType,
      durationMs: Date.now() - startedAt,
      body,
      truncated,
    };
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('API request timed out.', { cause: error });
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
