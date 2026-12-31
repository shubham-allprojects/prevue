import {
  buildRootCause,
  classifyOutcome,
  classifySeverity,
  compareFingerprints,
  fingerprintFor,
  groupByFingerprint,
  moduleForCheck,
} from './intelligence.js';

describe('bug intelligence classification', () => {
  it('classifies confirmed defects, potential issues and untested areas', () => {
    expect(classifyOutcome('fail')).toBe('confirmed_defect');
    expect(classifyOutcome('potential_issue')).toBe('potential_issue');
    expect(classifyOutcome('untested')).toBe('untested_area');
    expect(classifyOutcome('fail', 'confirmed_defect')).toBe('confirmed_defect');
  });

  it('assigns deterministic severity including informational untested areas', () => {
    expect(classifySeverity('flow.ui_success_api_failed', 'confirmed_defect')).toBe('critical');
    expect(classifySeverity('api.unexpected_status', 'confirmed_defect', 'HTTP 500')).toBe('high');
    expect(classifySeverity('console.error', 'confirmed_defect')).toBe('medium');
    expect(classifySeverity('button.interaction', 'confirmed_defect')).toBe('low');
    expect(classifySeverity('element.untested', 'untested_area')).toBe('informational');
    expect(classifySeverity('flow.incomplete_interaction', 'potential_issue')).toBe('medium');
    expect(classifySeverity('a11y.image-alt', 'confirmed_defect', 'impact serious')).toBe('high');
    expect(classifySeverity('perf.lcp', 'confirmed_defect', 'severity high')).toBe('high');
    expect(classifySeverity('sec.sensitive.private_key', 'confirmed_defect')).toBe('critical');
    expect(classifySeverity('sec.cookie.httponly_missing', 'confirmed_defect')).toBe('high');
    expect(classifySeverity('sec.headers.csp_missing', 'confirmed_defect')).toBe('medium');
    expect(classifySeverity('sec.headers.nosniff_missing', 'confirmed_defect')).toBe('low');
  });

  it('builds root-cause text from evidence and labels assumptions separately', () => {
    const cause = buildRootCause({
      checkId: 'api.unexpected_status',
      target: 'GET http://127.0.0.1/api/fail',
      classification: 'confirmed_defect',
      title: 'API request returned HTTP 500.',
      evidence: [
        {
          type: 'api_exchange',
          relativePath: 'scan/api.json',
          summary: 'Recorded API exchange returned HTTP 500.',
        },
      ],
    });

    expect(cause.summary).toContain('Recorded API exchange returned HTTP 500.');
    expect(cause.evidence).toEqual(['Recorded API exchange returned HTTP 500.']);
    expect(cause.assumptions[0]).toContain('Target database state was not inspected.');
  });

  it('groups duplicate fingerprints and compares repeated scans', () => {
    const grouped = groupByFingerprint([
      { fingerprint: fingerprintFor('console.error', 'http://app') },
      { fingerprint: fingerprintFor('console.error', 'http://app') },
      { fingerprint: fingerprintFor('api.timeout', 'GET /slow') },
    ]);
    expect(grouped).toHaveLength(2);

    const comparison = compareFingerprints(
      ['console.error:http://app', 'api.timeout:GET /slow'],
      [
        { fingerprint: 'console.error:http://app', status: 'open' },
        { fingerprint: 'network.request_failed:http://app', status: 'open' },
        { fingerprint: 'api.timeout:GET /slow', status: 'resolved' },
      ],
    );
    expect(comparison.persistent).toEqual(['console.error:http://app']);
    expect(comparison.reopened).toEqual(['api.timeout:GET /slow']);
    expect(comparison.resolved).toEqual(['network.request_failed:http://app']);
    expect(comparison.introduced).toEqual([]);
  });

  it('maps security checks onto the security finding module', () => {
    expect(moduleForCheck('sec.headers.csp_missing')).toBe('security');
    expect(moduleForCheck('console.error')).toBe('browser');
  });
});
