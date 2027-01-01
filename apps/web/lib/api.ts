import type { ResponseGuard } from '@/lib/api-guards';

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

/** The error's own message, or the fallback when something other than an Error was thrown. */
export function errorMessage(error: unknown, fallback = 'The API request failed.'): string {
  return error instanceof Error ? error.message : fallback;
}

const INVALID_RESPONSE_MESSAGE = 'The API returned an invalid response. Try again.';

const REQUEST_TIMED_OUT_MESSAGE = 'The API request timed out. Try again.';

const GET_TIMEOUT_MS = 20_000;
const SEND_TIMEOUT_MS = 30_000;
const LIFECYCLE_SEND_TIMEOUT_MS = 70_000;

type ApiRequestOptions = {
  signal?: AbortSignal;
};

type FileRequestOptions = ApiRequestOptions & {
  timeoutMs?: number;
  /** Used when a failed response gives no message of its own. */
  failedMessage?: string;
  timedOutMessage?: string;
};

function getApiBaseUrl(): string {
  if (typeof window === 'undefined') {
    return process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3101';
  }

  return '/backend';
}

function requestSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  if (!signal) {
    return timeout;
  }
  return AbortSignal.any([timeout, signal]);
}

function isCallerAbort(error: unknown, signal?: AbortSignal): boolean {
  return Boolean(signal?.aborted) && error instanceof DOMException && error.name === 'AbortError';
}

async function parseError(
  response: Response,
  fallback = `Request failed with status ${response.status}.`,
): Promise<string> {
  try {
    const body: unknown = await response.json();
    const message =
      typeof body === 'object' && body !== null && 'message' in body ? body.message : undefined;
    if (Array.isArray(message) && message.length > 0) {
      return message.join(' ');
    }
    if (typeof message === 'string' && message.length > 0) {
      return message;
    }
  } catch {
    // Use the fallback message when the API does not return JSON.
  }

  return fallback;
}

export function lifecycleSendTimeoutMs(): number {
  return LIFECYCLE_SEND_TIMEOUT_MS;
}

function networkError(error: unknown, timedOutMessage = REQUEST_TIMED_OUT_MESSAGE): ApiError {
  if (error instanceof ApiError) {
    return error;
  }
  if (
    error instanceof DOMException &&
    (error.name === 'AbortError' || error.name === 'TimeoutError')
  ) {
    return new ApiError(timedOutMessage, 408);
  }
  if (error instanceof SyntaxError) {
    return new ApiError(INVALID_RESPONSE_MESSAGE, 0);
  }
  return new ApiError('Unable to reach Prevue. Check that the API is running and try again.', 0);
}

async function readJson<T>(response: Response, isExpected: ResponseGuard<T>): Promise<T> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new ApiError(INVALID_RESPONSE_MESSAGE, response.status);
  }
  if (!isExpected(body)) {
    throw new ApiError(INVALID_RESPONSE_MESSAGE, response.status);
  }
  return body;
}

export function apiUrl(path: string): string {
  return `${getApiBaseUrl()}${path}`;
}

export async function apiGetBlob(path: string, options?: FileRequestOptions): Promise<Blob> {
  try {
    const response = await fetch(apiUrl(path), {
      cache: 'no-store',
      signal: requestSignal(options?.timeoutMs ?? GET_TIMEOUT_MS, options?.signal),
    });

    if (!response.ok) {
      throw new ApiError(await parseError(response, options?.failedMessage), response.status);
    }

    return response.blob();
  } catch (error) {
    if (isCallerAbort(error, options?.signal)) {
      throw error;
    }
    throw networkError(error, options?.timedOutMessage);
  }
}

/** Requests a file and saves it in the browser under the given name. */
export async function apiDownload(
  path: string,
  fileName: string,
  options?: FileRequestOptions,
): Promise<void> {
  const url = URL.createObjectURL(await apiGetBlob(path, options));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export async function apiGet<T>(
  path: string,
  isExpected: ResponseGuard<T>,
  options?: ApiRequestOptions,
): Promise<T> {
  try {
    const response = await fetch(`${getApiBaseUrl()}${path}`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: requestSignal(GET_TIMEOUT_MS, options?.signal),
    });

    if (!response.ok) {
      throw new ApiError(await parseError(response), response.status);
    }

    return await readJson(response, isExpected);
  } catch (error) {
    if (isCallerAbort(error, options?.signal)) {
      throw error;
    }
    throw networkError(error);
  }
}

export async function apiSend<T>(
  path: string,
  method: 'POST' | 'PATCH',
  isExpected: ResponseGuard<T>,
  body?: unknown,
  timeoutMs = SEND_TIMEOUT_MS,
): Promise<T> {
  try {
    const response = await fetch(`${getApiBaseUrl()}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      throw new ApiError(await parseError(response), response.status);
    }

    return await readJson(response, isExpected);
  } catch (error) {
    throw networkError(error);
  }
}
