import { severityFromImpact, WCAG_TAGS } from './axe-runner.js';

describe('axe accessibility mapping', () => {
  it('maps axe impact to finding severity without claiming full WCAG coverage', () => {
    expect(severityFromImpact('critical')).toBe('critical');
    expect(severityFromImpact('serious')).toBe('high');
    expect(severityFromImpact('moderate')).toBe('medium');
    expect(severityFromImpact('minor')).toBe('low');
    expect(severityFromImpact(null)).toBe('informational');
    expect(WCAG_TAGS).toContain('wcag2aa');
  });
});
