import { safeHttpGet } from '../applications/safe-http.js';
import {
  normalizeAndValidateTargetUrl,
  TargetUrlValidationError,
} from '../applications/target-url.js';

export type SecurityHttpResponse = {
  url: string;
  status: number;
  headers: Record<string, string>;
  setCookie: string[];
  location: string | null;
  body: string;
};

const MAX_BODY_BYTES = 256_000;

export async function securityGet(
  url: string,
  allowedOrigins: Set<string>,
  timeoutMs: number,
): Promise<SecurityHttpResponse> {
  const normalized = await assertAuthorizedUrl(url, allowedOrigins);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await safeHttpGet(normalized, {
      signal: controller.signal,
      headers: { accept: 'text/html, application/json, text/plain, */*' },
      maxBytes: MAX_BODY_BYTES,
    });
    return {
      url: normalized,
      status: response.status,
      headers: response.headers,
      setCookie: response.setCookie,
      location: response.headers.location ?? null,
      body: response.body.subarray(0, MAX_BODY_BYTES).toString('utf8'),
    };
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('Security request timed out.', { cause: error });
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function assertAuthorizedUrl(
  url: string,
  allowedOrigins: Set<string>,
): Promise<string> {
  const normalized = await normalizeAndValidateTargetUrl(url);
  if (!allowedOrigins.has(new URL(normalized).origin)) {
    throw new TargetUrlValidationError('URL is outside the authorized security destinations.');
  }
  return normalized;
}
