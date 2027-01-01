import {
  completedPagesFor,
  isFreshCompletedStandardScan,
  readCheckpoint,
  readStandardScanFreshnessMs,
  selectReusableStandardScan,
  withCompletedPage,
  writeCheckpoint,
} from './scan-orchestration.js';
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

  it('keeps completed page checkpoints for scenario-level recovery', () => {
    const snapshot = writeCheckpoint(JSON.stringify({ mode: 'standard' }), {
      completedPages: withCompletedPage('{}', 'browser', 'https://example.com/'),
      discoveryLinks: { 'https://example.com/': ['https://example.com/about'] },
    });
    expect(completedPagesFor(snapshot, 'browser')).toEqual(['https://example.com/']);
    expect(readCheckpoint(snapshot).discoveryLinks['https://example.com/']).toEqual([
      'https://example.com/about',
    ]);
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

describe('Standard Scan reuse selection', () => {
  const startUrl = 'https://example.com';
  const now = Date.parse('2026-06-02T12:00:00.000Z');

  function candidate(
    id: string,
    finishedAt: string,
    overrides: Partial<{
      status: string;
      deletedAt: Date | null;
      finishedAt: Date | null;
      failureReason: string | null;
      configSnapshot: string;
    }> = {},
  ) {
    return {
      id,
      status: 'completed',
      deletedAt: null,
      finishedAt: new Date(finishedAt),
      failureReason: null,
      configSnapshot: JSON.stringify({ mode: 'standard', baseUrl: startUrl }),
      ...overrides,
    };
  }

  it('selects the most recently completed Standard Scan when several are eligible', () => {
    const older = candidate('older', '2026-06-02T08:00:00.000Z');
    const newest = candidate('newest', '2026-06-02T11:30:00.000Z');
    const middle = candidate('middle', '2026-06-02T10:00:00.000Z');

    expect(selectReusableStandardScan([older, newest, middle], startUrl, now)?.id).toBe('newest');
    expect(selectReusableStandardScan([newest, older, middle], startUrl, now)?.id).toBe('newest');
    expect(selectReusableStandardScan([middle, older, newest], startUrl, now)?.id).toBe('newest');
  });

  it('orders eligible scans by completion timestamp rather than input order', () => {
    const createdFirstButFinishedLater = candidate('later-finish', '2026-06-02T11:00:00.000Z');
    const createdLaterButFinishedEarlier = candidate('earlier-finish', '2026-06-02T09:00:00.000Z');

    expect(
      selectReusableStandardScan(
        [createdLaterButFinishedEarlier, createdFirstButFinishedLater],
        startUrl,
        now,
      )?.id,
    ).toBe('later-finish');
  });

  it('matches equivalent normalized URLs before choosing the newest scan', () => {
    const olderExact = candidate('older-exact', '2026-06-02T08:00:00.000Z');
    const newestEquivalent = candidate('newest-equivalent', '2026-06-02T11:00:00.000Z', {
      configSnapshot: JSON.stringify({ mode: 'standard', baseUrl: 'https://example.com/' }),
    });
    const otherUrl = candidate('other-url', '2026-06-02T11:45:00.000Z', {
      configSnapshot: JSON.stringify({ mode: 'standard', baseUrl: 'https://example.com/app' }),
    });

    expect(
      selectReusableStandardScan(
        [olderExact, newestEquivalent, otherUrl],
        'https://example.com',
        now,
      )?.id,
    ).toBe('newest-equivalent');
  });

  it('skips ineligible scans and returns null when none remain', () => {
    const eligible = candidate('eligible', '2026-06-02T09:00:00.000Z');
    const newerFailed = candidate('failed', '2026-06-02T11:50:00.000Z', { status: 'failed' });
    const newerCancelled = candidate('cancelled', '2026-06-02T11:40:00.000Z', {
      status: 'cancelled',
    });
    const running = candidate('running', '2026-06-02T11:30:00.000Z', {
      status: 'running',
      finishedAt: null,
    });
    const paused = candidate('paused', '2026-06-02T11:20:00.000Z', {
      status: 'paused',
      finishedAt: null,
    });
    const incomplete = candidate('incomplete', '2026-06-02T11:10:00.000Z', { finishedAt: null });
    const deleted = candidate('deleted', '2026-06-02T11:05:00.000Z', { deletedAt: new Date(now) });
    const expired = candidate('expired', '2026-06-01T11:00:00.000Z');
    const aiAdvanced = candidate('ai', '2026-06-02T11:55:00.000Z', {
      configSnapshot: JSON.stringify({ mode: 'ai_advanced', baseUrl: startUrl }),
    });

    expect(
      selectReusableStandardScan(
        [
          newerFailed,
          newerCancelled,
          running,
          paused,
          incomplete,
          deleted,
          expired,
          aiAdvanced,
          eligible,
        ],
        startUrl,
        now,
      )?.id,
    ).toBe('eligible');
    expect(
      selectReusableStandardScan(
        [newerFailed, newerCancelled, running, paused, incomplete, deleted, expired, aiAdvanced],
        startUrl,
        now,
      ),
    ).toBeNull();
  });
});

describe('transient retry classification', () => {
  it('retries network and timeout failures but not quota or auth failures', () => {
    expect(classifyRetryableFailure({ message: 'network timeout' }).retryable).toBe(true);
    expect(classifyRetryableFailure({ status: 503, message: 'unavailable' }).retryable).toBe(true);
    expect(classifyRetryableFailure({ status: 429, code: 'insufficient_quota' }).retryable).toBe(
      false,
    );
    expect(classifyRetryableFailure({ status: 401, message: 'invalid_api_key' }).retryable).toBe(
      false,
    );
    expect(
      classifyRetryableFailure({ message: 'page.goto: net::ERR_CONNECTION_REFUSED' }).retryable,
    ).toBe(true);
    expect(classifyRetryableFailure({ message: 'page.goto: net::ERR_FAILED' }).retryable).toBe(
      true,
    );
    expect(classifyRetryableFailure({ message: 'billing_hard_limit' }).retryable).toBe(false);
  });

  it('honours Retry-After when present', () => {
    expect(retryDelayMs(0, 2000)).toBe(2000);
    expect(retryDelayMs(0, null)).toBeGreaterThanOrEqual(1000);
    expect(retryDelayMs(0, null)).toBeLessThan(1250);
    expect(retryDelayMs(1, null)).toBeGreaterThanOrEqual(2000);
    expect(retryDelayMs(1, null)).toBeLessThan(2250);
    expect(retryDelayMs(2, null)).toBeGreaterThanOrEqual(4000);
    expect(retryDelayMs(2, null)).toBeLessThan(4250);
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
        throw Object.assign(new Error('insufficient_quota'), {
          status: 429,
          code: 'insufficient_quota',
        });
      }),
    ).rejects.toThrow('insufficient_quota');
    expect(quotaAttempts).toBe(1);
  });
});
