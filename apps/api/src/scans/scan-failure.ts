import { redactAndTruncate } from '../security/redact.js';

const MAX_LOG_LENGTH = 300;
const DATABASE_FAILURE =
  'Scan data could not be saved because of a database error. Retry the scan to continue from its last checkpoint.';

export function isDatabaseError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return (
    /^(?:PrismaClient|DriverAdapter|Sqlite)/.test(error.name) ||
    readCode(error).startsWith('SQLITE_')
  );
}

export function compactFailureReason(reason: string): string {
  const sentences = reason
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter((part) => part !== '');
  return [...new Set(sentences)].join(' ');
}

// The reason shown to the user. Database errors can contain queries and file paths, so those stay out of it.
export function failureReason(error: unknown, fallback: string): string {
  if (isDatabaseError(error)) {
    return DATABASE_FAILURE;
  }
  return error instanceof Error
    ? redactAndTruncate(compactFailureReason(error.message), MAX_LOG_LENGTH)
    : fallback;
}

// One log-safe line. Prisma puts the cause last, after the query it was running.
export function describeFailure(error: unknown): string {
  if (!(error instanceof Error)) {
    return 'Unknown error';
  }
  const lines = error.message
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  const message = isDatabaseError(error) ? lines.at(-1) : lines.join(' ');
  const code = readCode(error);
  return redactAndTruncate(
    `${error.name}${code === '' ? '' : ` ${code}`}: ${message ?? 'no details'}`,
    MAX_LOG_LENGTH,
  );
}

function readCode(error: Error): string {
  const { code } = error as { code?: unknown };
  return typeof code === 'string' ? code : '';
}
