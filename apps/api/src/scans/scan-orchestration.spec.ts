import { isFreshCompletedStandardScan, readStandardScanFreshnessMs } from './scan-orchestration.js';
import { classifyRetryableFailure, retryDelayMs, withBoundedRetry } from './scan-retry.js';

describe('Standard Scan reuse policy', () => {
  const fresh = {
    status: 'completed',
    deletedAt: null,
    finishedAt: new Date(),
    failureReason: null,
    configSnapshot: JSON.stringify({ mode: 'standard' }),
  };

  it('reuses only a recent completed Standard Scan', () => {
    expect(isFreshCompletedStandardScan(fresh)).toBe(true);
    expect(isFreshCompletedStandardScan({ ...fresh, status: 'failed' })).toBe(false);
    expect(isFreshCompletedStandardScan({ ...fresh, status: 'cancelled' })).toBe(false);
    expect(isFreshCompletedStandardScan({ ...fresh, status: 'running' })).toBe(false);
    expect(isFreshCompletedStandardScan({ ...fresh, status: 'paused' })).toBe(false);
    expect(isFreshCompletedStandardScan({ ...fresh, finishedAt: null })).toBe(false);
    expect(isFreshCompletedStandardScan({ ...fresh, deletedAt: new Date() })).toBe(false);
    expect(
      isFreshCompletedStandardScan({
        ...fresh,
        configSnapshot: JSON.stringify({ mode: 'ai_advanced' }),
      }),
    ).toBe(false);
  });

  it('rejects stale completed Standard Scans', () => {
    expect(
      isFreshCompletedStandardScan({
        ...fresh,
        finishedAt: new Date(Date.now() - readStandardScanFreshnessMs() - 1000),
      }),
    ).toBe(false);
  });
});

describe('transient retry classification', () => {
  it('retries network and timeout failures but not quota or auth failures', () => {
    expect(classifyRetryableFailure({ message: 'network timeout' }).retryable).toBe(true);
    expect(classifyRetryableFailure({ status: 503, message: 'unavailable' }).retryable).toBe(true);
    expect(classifyRetryableFailure({ status: 429, code: 'insufficient_quota' }).retryable).toBe(false);
    expect(classifyRetryableFailure({ status: 401, message: 'invalid_api_key' }).retryable).toBe(false);
  });

  it('honours Retry-After when present', () => {
    expect(retryDelayMs(0, 2000)).toBe(2000);
  });

  it('retries transient failures with a bound and does not retry quota failures', async () => {
    let attempts = 0;
    await expect(
      withBoundedRetry(async () => {
        attempts += 1;
        if (attempts < 3) {
          throw Object.assign(new Error('network timeout'), { status: 503 });
        }
        return 'ok';
      }),
    ).resolves.toBe('ok');
    expect(attempts).toBe(3);

    let quotaAttempts = 0;
    await expect(
      withBoundedRetry(async () => {
        quotaAttempts += 1;
        throw Object.assign(new Error('insufficient_quota'), { status: 429, code: 'insufficient_quota' });
      }),
    ).rejects.toThrow('insufficient_quota');
    expect(quotaAttempts).toBe(1);
  });
});
