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

  it('keeps recorded URLs and CSP hashes intact', () => {
    const affectedUrl = 'http://localhost:3100/scans/cmydj35820000egr6gc5dy5m6';
    const html = renderReportHtml({
      scanId: 'cmydj35820000egr6gc5dy5m6',
      applicationId: 'app-1',
      applicationUrl: 'http://localhost:3100',
      scanStatus: 'completed',
      failureReason: null,
      verdict: 'ready_with_warnings',
      generatedAt: '2026-12-31T00:00:00.000Z',
      counts: {
        routes: 1,
        elements: 1,
        testResults: 1,
        findings: 1,
        openFindings: 1,
        introduced: 1,
        persistent: 0,
        resolved: 0,
        reopened: 0,
        regressions: 0,
        expectedChanges: 0,
      },
      checks: { total: 1, passed: 0, failed: 1, potential: 0, untested: 0 },
      modules: [],
      findings: [
        {
          fingerprint: `console.error:${affectedUrl}`,
          title: `console.error failed for ${affectedUrl}.`,
          description: `Console errors on ${affectedUrl}: hash ('sha256-+2CzKwle/NJ0UvucUOLdugo4JHh0ey6H2Nd6GiSF5V4=').`,
          severity: 'medium',
          classification: 'confirmed_defect',
          status: 'open',
          comparison: 'introduced',
          module: 'browser',
          affectedUrl,
          reproductionSteps: [`Open ${affectedUrl}`],
          expectedBehavior: 'The page should load without console errors.',
          actualBehavior: `Console errors on ${affectedUrl}.`,
          suggestedFix: 'Suggestion: fix the recorded console error.',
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
        coverageLimited: false,
        uncoveredRoutes: [],
        untestedElements: [],
        untestedAreas: [],
      },
      regressionCounts: { introduced: 1, persistent: 0, resolved: 0, reopened: 0 },
      regression: null,
      readiness: {
        verdict: 'ready_with_warnings',
        blockers: [],
        warnings: [],
        limitations: [],
        disclaimer: 'This Pre-QA assessment is based only on stored scan evidence.',
      },
    } as ScanReportResponse);

    expect(html).toContain(`Open ${affectedUrl}`);
    expect(html).toContain(`console.error on ${affectedUrl}.`);
    expect(html).toContain('sha256-+2CzKwle/NJ0UvucUOLdugo4JHh0ey6H2Nd6GiSF5V4=');
    expect(html).not.toContain(`scans/${affectedUrl}`);
  });
});
