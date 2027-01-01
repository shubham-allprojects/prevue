import {
  completedScanDurationMs,
  estimateRemainingSeconds,
  historyFromCompletedScans,
  type RemainingTimeEstimateInput,
} from './scan-remaining-time.js';

const startedAt = new Date('2027-01-01T10:00:00.000Z');
const nowMs = startedAt.getTime() + 20_000;

function baseInput(
  overrides: Partial<RemainingTimeEstimateInput> = {},
): RemainingTimeEstimateInput {
  return {
    status: 'running',
    progressPercent: 40,
    startedAt,
    pausedMs: 0,
    applicationId: 'app-1',
    mode: 'standard',
    nowMs,
    history: [
      { applicationId: 'app-1', mode: 'standard', durationMs: 60_000 },
      { applicationId: 'app-1', mode: 'standard', durationMs: 50_000 },
    ],
    ...overrides,
  };
}

describe('scan remaining time estimates', () => {
  it('returns no estimate when completed history is missing', () => {
    expect(estimateRemainingSeconds(baseInput({ history: [] }))).toBeNull();
  });

  it('ignores completed scans of a different scan type', () => {
    expect(
      estimateRemainingSeconds(
        baseInput({
          history: [{ applicationId: 'app-1', mode: 'ai_advanced', durationMs: 90_000 }],
        }),
      ),
    ).toBeNull();
  });

  it('does not estimate queued, completed, failed, or cancelled scans', () => {
    expect(estimateRemainingSeconds(baseInput({ status: 'queued' }))).toBeNull();
    expect(estimateRemainingSeconds(baseInput({ status: 'completed' }))).toBeNull();
    expect(estimateRemainingSeconds(baseInput({ status: 'failed' }))).toBeNull();
    expect(estimateRemainingSeconds(baseInput({ status: 'cancelled' }))).toBeNull();
  });

  it('uses historical duration and current progress for a running scan', () => {
    const remaining = estimateRemainingSeconds(baseInput());
    expect(remaining).not.toBeNull();
    expect(remaining).toBeGreaterThan(0);
    // 20s elapsed at 40% implies about 30s left from progress, and about 35s from a 55s median.
    // The estimate then adds the 120s safety buffer.
    expect(remaining).toBeGreaterThanOrEqual(145);
    expect(remaining).toBeLessThanOrEqual(160);
  });

  it('prefers completed scans from the same application', () => {
    const remaining = estimateRemainingSeconds(
      baseInput({
        progressPercent: 5,
        history: [
          { applicationId: 'app-1', mode: 'standard', durationMs: 40_000 },
          { applicationId: 'other-app', mode: 'standard', durationMs: 180_000 },
        ],
      }),
    );
    expect(remaining).toBe(140);
  });

  it('adds the same 120-second safety buffer to Standard and AI Advanced Scans', () => {
    const standard = estimateRemainingSeconds(
      baseInput({
        progressPercent: 5,
        history: [{ applicationId: 'app-1', mode: 'standard', durationMs: 40_000 }],
      }),
    );
    const aiAdvanced = estimateRemainingSeconds(
      baseInput({
        mode: 'ai_advanced',
        progressPercent: 5,
        history: [{ applicationId: 'app-1', mode: 'ai_advanced', durationMs: 40_000 }],
      }),
    );
    expect(standard).toBe(140);
    expect(aiAdvanced).toBe(140);
  });

  it('freezes elapsed time while paused instead of counting pause duration as work', () => {
    const running = estimateRemainingSeconds(baseInput({ pausedMs: 0 }));
    const paused = estimateRemainingSeconds(
      baseInput({
        status: 'paused',
        pausedMs: 15_000,
        nowMs: startedAt.getTime() + 35_000,
      }),
    );
    expect(paused).toBe(running);
  });

  it('returns no estimate after the scan has already outlasted the available evidence', () => {
    expect(
      estimateRemainingSeconds(
        baseInput({
          progressPercent: 8,
          nowMs: startedAt.getTime() + 180_000,
        }),
      ),
    ).toBeNull();
  });

  it('never returns a negative or zero countdown', () => {
    const remaining = estimateRemainingSeconds(
      baseInput({
        progressPercent: 99,
        nowMs: startedAt.getTime() + 54_000,
      }),
    );
    expect(remaining === null || remaining > 0).toBe(true);
  });

  it('keeps a positive estimate near completion by applying the safety buffer', () => {
    const remaining = estimateRemainingSeconds(
      baseInput({
        progressPercent: 99,
        nowMs: startedAt.getTime() + 54_500,
        history: [{ applicationId: 'app-1', mode: 'standard', durationMs: 55_000 }],
      }),
    );
    expect(remaining).not.toBeNull();
    expect(remaining).toBeGreaterThanOrEqual(120);
  });

  it('builds history only from completed scans with a real duration', () => {
    expect(completedScanDurationMs(startedAt, new Date(startedAt.getTime() + 12_000))).toBe(12_000);
    expect(completedScanDurationMs(startedAt, startedAt)).toBeNull();
    expect(
      historyFromCompletedScans([
        {
          targetApplicationId: 'app-1',
          startedAt,
          finishedAt: new Date(startedAt.getTime() + 30_000),
          configSnapshot: JSON.stringify({ mode: 'standard' }),
        },
        {
          targetApplicationId: 'app-1',
          startedAt,
          finishedAt: null,
          configSnapshot: JSON.stringify({ mode: 'ai_advanced' }),
        },
      ]),
    ).toEqual([{ applicationId: 'app-1', mode: 'standard', durationMs: 30_000 }]);
  });
});
