import { renderReportHtml } from './html.js';
import type { ScanReportResponse } from './report.types.js';

describe('HTML report export', () => {
  it('renders detected problems, evidence and escaped content', () => {
    const html = renderReportHtml({
      scanId: 'scan-1',
      applicationId: 'app-1',
      applicationUrl: 'http://app',
      scanStatus: 'completed',
      failureReason: null,
      verdict: 'ready_with_warnings',
      generatedAt: '2026-12-31T00:00:00.000Z',
      counts: {
        routes: 1,
        elements: 1,
        testResults: 2,
        findings: 1,
        openFindings: 1,
        introduced: 1,
        persistent: 0,
        resolved: 0,
        reopened: 0,
        regressions: 0,
        expectedChanges: 0,
      },
      checks: { total: 2, passed: 1, failed: 0, potential: 0, untested: 1 },
      modules: [
        {
          id: 'security',
          status: 'completed',
          checks: { total: 2, passed: 1, failed: 0, potential: 0, untested: 1 },
          untested: [{ checkId: 'sec.tls.protocol', target: 'http://app', outcome: 'untested' }],
        },
      ],
      findings: [
        {
          fingerprint: 'console.error:<script>',
          title: 'Console error',
          severity: 'medium',
          classification: 'confirmed_defect',
          status: 'open',
          comparison: 'introduced',
          module: 'browser',
          reproductionSteps: ['Open the page'],
          evidence: [],
        },
      ],
      findingsBySeverity: { medium: [] },
      findingsByClassification: { confirmed_defect: [] },
      coverage: {
        routes: 1,
        elements: 1,
        maxPages: 1,
        maxDepth: 1,
        coverageLimited: true,
        uncoveredRoutes: [],
        untestedElements: ['button#save'],
        untestedAreas: ['sec.tls.protocol http://app'],
      },
      regressionCounts: { introduced: 1, persistent: 0, resolved: 0, reopened: 0 },
      regression: null,
      readiness: {
        verdict: 'ready_with_warnings',
        blockers: [],
        warnings: ['1 check(s) were untested and are not treated as passed.'],
        limitations: ['Untested checks remain outside the assessed coverage.'],
        disclaimer: 'This Pre-QA assessment is based only on stored scan evidence.',
      },
    } as ScanReportResponse);

    expect(html).toContain('Prevue fix report');
    expect(html).toContain('http://app');
    expect(html).toContain('Console error');
    expect(html).toContain('Expected behaviour');
    expect(html).toContain('Suggested fix');
    expect(html).not.toContain('OpenAI');
    expect(html).not.toContain('AI hypothesis');
    expect(html).not.toContain('scan-1');
    expect(html).not.toContain('Pre-QA');
    expect(html).not.toContain('untested');
  });
});
