import { assessReadiness, countOutcomes } from './readiness.js';

describe('pre-QA readiness assessment', () => {
  it('counts untested checks separately from passed checks', () => {
    expect(
      countOutcomes(['pass', 'fail', 'potential_issue', 'untested', 'skipped', 'error']),
    ).toEqual({
      total: 6,
      passed: 1,
      failed: 2,
      potential: 1,
      untested: 2,
    });
  });

  it('does not treat untested areas as ready and uses no numeric score', () => {
    const assessment = assessReadiness({
      scanStatus: 'completed',
      failureReason: null,
      modulesNotRun: [],
      openFindings: [],
      untestedChecks: 3,
      potentialChecks: 0,
      findingsMissingEvidence: 0,
      coverageLimited: false,
    });
    expect(assessment.verdict).toBe('ready_with_warnings');
    expect(assessment.warnings.some((item) => item.includes('untested'))).toBe(true);
    expect(assessment.disclaimer).toContain('does not establish complete application correctness');
    expect(JSON.stringify(assessment)).not.toMatch(/score/i);
  });

  it('marks failed scans and high findings as not ready', () => {
    expect(
      assessReadiness({
        scanStatus: 'failed',
        failureReason: 'Target unreachable.',
        modulesNotRun: ['browser'],
        openFindings: [],
        untestedChecks: 0,
        potentialChecks: 0,
        findingsMissingEvidence: 0,
        coverageLimited: false,
      }).verdict,
    ).toBe('not_ready');

    expect(
      assessReadiness({
        scanStatus: 'completed',
        failureReason: null,
        modulesNotRun: [],
        openFindings: [
          {
            severity: 'high',
            title: 'Cookie missing HttpOnly.',
            fingerprint: 'sec.cookie.httponly_missing:x',
          },
        ],
        untestedChecks: 0,
        potentialChecks: 0,
        findingsMissingEvidence: 0,
        coverageLimited: false,
      }).blockers[0],
    ).toContain('high');
  });

  it('records missing evidence as a warning rather than a pass', () => {
    const assessment = assessReadiness({
      scanStatus: 'completed',
      failureReason: null,
      modulesNotRun: [],
      openFindings: [],
      untestedChecks: 0,
      potentialChecks: 0,
      findingsMissingEvidence: 1,
      coverageLimited: false,
    });
    expect(assessment.verdict).toBe('ready_with_warnings');
    expect(assessment.warnings[0]).toContain('no stored evidence');
  });
});
