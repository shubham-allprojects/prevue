import { HttpException, HttpStatus } from '@nestjs/common';

export type AiScanErrorCode =
  | 'openai_not_configured'
  | 'openai_quota'
  | 'openai_auth'
  | 'openai_rate_limit'
  | 'openai_network'
  | 'openai_model'
  | 'openai_service';

export class AiScanError extends Error {
  readonly code: AiScanErrorCode;

  constructor(code: AiScanErrorCode, message: string) {
    super(message);
    this.name = 'AiScanError';
    this.code = code;
  }
}

export class AiScanCancelledError extends Error {
  constructor() {
    super('AI Advanced Scan was cancelled.');
    this.name = 'AiScanCancelledError';
  }
}

export class AiScanTimeoutError extends Error {
  constructor() {
    super('AI Advanced Scan timed out.');
    this.name = 'AiScanTimeoutError';
  }
}

const QUOTA_MARKERS = [
  'insufficient_quota',
  'billing_hard_limit',
  'billing_not_active',
  'exceeded your current quota',
  'credit balance',
  'usage limit',
  'quota exceeded',
];

export function classifyOpenAiFailure(error: unknown): AiScanError {
  if (error instanceof AiScanError) {
    return error;
  }

  const status = readNumber(error, 'status');
  const haystack =
    `${readString(error, 'code')} ${readString(error, 'type')} ${readString(error, 'message')}`.toLowerCase();
  const name = readString(error, 'name').toLowerCase();

  if (
    status === 401 ||
    haystack.includes('invalid_api_key') ||
    haystack.includes('authentication')
  ) {
    return new AiScanError(
      'openai_auth',
      'AI Advanced Scanning is unavailable because the OpenAI API key was rejected.',
    );
  }
  if (QUOTA_MARKERS.some((marker) => haystack.includes(marker))) {
    return new AiScanError(
      'openai_quota',
      'AI Advanced Scanning is temporarily unavailable because the OpenAI API credit balance or usage limit has been reached.',
    );
  }
  if (status === 429 || haystack.includes('rate_limit')) {
    return new AiScanError(
      'openai_rate_limit',
      'AI Advanced Scanning is temporarily unavailable because OpenAI rate-limited the request.',
    );
  }
  if (
    haystack.includes('model') &&
    (haystack.includes('not found') || haystack.includes('does not exist') || status === 404)
  ) {
    return new AiScanError(
      'openai_model',
      'AI Advanced Scanning failed because the configured OpenAI model is invalid.',
    );
  }
  if (
    name.includes('apiconnection') ||
    name.includes('timeout') ||
    haystack.includes('enotfound') ||
    haystack.includes('econnreset') ||
    haystack.includes('econnrefused') ||
    haystack.includes('fetch failed') ||
    haystack.includes('network')
  ) {
    return new AiScanError(
      'openai_network',
      'AI Advanced Scanning could not reach OpenAI. Check the network connection and try again.',
    );
  }
  return new AiScanError(
    'openai_service',
    'AI Advanced Scanning failed because OpenAI returned a service error.',
  );
}

export function notConfiguredHttpError(): HttpException {
  return new HttpException(
    {
      statusCode: HttpStatus.SERVICE_UNAVAILABLE,
      message: 'AI Advanced Scanning is unavailable because OpenAI is not configured.',
      code: 'openai_not_configured',
    },
    HttpStatus.SERVICE_UNAVAILABLE,
  );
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
