import { describeFailure, failureReason, isDatabaseError } from './scan-failure.js';

function databaseError(): Error {
  const error = new Error(
    '\nInvalid `prisma.scan.update()` invocation in C:\\Prevue\\scans.ts\n  data: { url: "https://x.test/?token=hunter2-Zx81" }\n\ndatabase is locked',
  );
  error.name = 'PrismaClientKnownRequestError';
  return Object.assign(error, { code: 'P2010' });
}

describe('scan failures', () => {
  it('keeps the query and its values out of logs and failure reasons', () => {
    const error = databaseError();
    expect(isDatabaseError(error)).toBe(true);
    expect(describeFailure(error)).toBe('PrismaClientKnownRequestError P2010: database is locked');
    expect(failureReason(error, 'fallback')).toContain('database error');
    expect(failureReason(error, 'fallback')).not.toContain('scans.ts');
  });

  it('keeps other failure reasons and redacts secrets in logs', () => {
    const error = new Error('Page failed: password=hunter2-Zx81');
    expect(isDatabaseError(error)).toBe(false);
    expect(failureReason(error, 'fallback')).toContain('Page failed');
    expect(failureReason(error, 'fallback')).not.toContain('hunter2');
    expect(failureReason('text', 'fallback')).toBe('fallback');
    expect(describeFailure(error)).toContain('Page failed');
    expect(describeFailure(error)).not.toContain('hunter2');
  });
});
