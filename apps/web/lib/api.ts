export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

const GET_TIMEOUT_MS = 20_000;
const SEND_TIMEOUT_MS = 30_000;
const LIFECYCLE_SEND_TIMEOUT_MS = 70_000;

type ApiRequestOptions = {
  signal?: AbortSignal;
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

async function parseError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { message?: string | string[] };
    if (Array.isArray(body.message)) {
      return body.message.join(' ');
    }
    if (typeof body.message === 'string' && body.message.length > 0) {
      return body.message;
    }
  } catch {
    // Use the fallback message when the API does not return JSON.
  }

  return `Request failed with status ${response.status}.`;
}

export function lifecycleSendTimeoutMs(): number {
  return LIFECYCLE_SEND_TIMEOUT_MS;
}

function networkError(error: unknown): ApiError {
  if (error instanceof ApiError) {
    return error;
  }
  if (
    error instanceof DOMException &&
    (error.name === 'AbortError' || error.name === 'TimeoutError')
  ) {
    return new ApiError('The API request timed out. Try again.', 408);
  }
  if (error instanceof SyntaxError) {
    return new ApiError('The API returned an invalid response. Try again.', 0);
  }
  return new ApiError('Unable to reach Prevue. Check that the API is running and try again.', 0);
}

async function readJson<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiError('The API returned an invalid response. Try again.', response.status);
  }
}

export function apiUrl(path: string): string {
  return `${getApiBaseUrl()}${path}`;
}

export async function apiGetBlob(path: string, options?: ApiRequestOptions): Promise<Blob> {
  try {
    const response = await fetch(apiUrl(path), {
      cache: 'no-store',
      signal: requestSignal(GET_TIMEOUT_MS, options?.signal),
    });

    if (!response.ok) {
      throw new ApiError(await parseError(response), response.status);
    }

    return response.blob();
  } catch (error) {
    if (isCallerAbort(error, options?.signal)) {
      throw error;
    }
    throw networkError(error);
  }
}

export async function apiGet<T>(path: string, options?: ApiRequestOptions): Promise<T> {
  try {
    const response = await fetch(`${getApiBaseUrl()}${path}`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: requestSignal(GET_TIMEOUT_MS, options?.signal),
    });

    if (!response.ok) {
      throw new ApiError(await parseError(response), response.status);
    }

    return readJson<T>(response);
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

    if (response.status === 204) {
      return undefined as T;
    }

    return readJson<T>(response);
  } catch (error) {
    throw networkError(error);
  }
}
