import { assessScanHealth } from './scan-health.js';

describe('scan health summary', () => {
  it('returns Looks Good for a completed scan with no actionable problems', () => {
    const health = assessScanHealth({
      status: 'completed',
      failureReason: null,
      groups: [{ severity: 'informational', classification: 'untested_area', occurrenceCount: 2 }],
    });
    expect(health.available).toBe(true);
    expect(health.state).toBe('looks_good');
    expect(health.label).toBe('Looks Good');
    expect(health.explanation).toContain('does not mean the application is free of bugs');
  });

  it('returns Issues Found when actionable problems exist without critical issues', () => {
    const health = assessScanHealth({
      status: 'completed',
      failureReason: null,
      groups: [
        { severity: 'medium', classification: 'confirmed_defect', occurrenceCount: 4 },
        { severity: 'high', classification: 'confirmed_defect', occurrenceCount: 2 },
      ],
    });
    expect(health.state).toBe('issues_found');
    expect(health.problemCount).toBe(2);
    expect(health.occurrenceCount).toBe(6);
  });

  it('returns Critical Issues Found when a critical problem exists', () => {
    const health = assessScanHealth({
      status: 'completed',
      failureReason: null,
      groups: [{ severity: 'critical', classification: 'confirmed_defect', occurrenceCount: 1 }],
    });
    expect(health.state).toBe('critical_issues_found');
    expect(health.criticalCount).toBe(1);
  });

  it('never returns a positive health state for failed or cancelled scans', () => {
    expect(
      assessScanHealth({ status: 'failed', failureReason: 'Timed out.', groups: [] }).state,
    ).toBeNull();
    expect(
      assessScanHealth({ status: 'cancelled', failureReason: null, groups: [] }).available,
    ).toBe(false);
    expect(
      assessScanHealth({ status: 'running', failureReason: null, groups: [] }).label,
    ).toBeNull();
  });
});
