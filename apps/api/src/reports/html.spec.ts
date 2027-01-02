import { renderReportHtml } from './html.js';
import { curateDeveloperReport, serializeDeveloperReport } from './report-export.js';
import type { ScanReportResponse } from './report.types.js';

describe('HTML report export', () => {
  it('renders detected problems, evidence and escaped content', () => {
    const html = renderReportHtml({
      scanId: 'scan-1',
      applicationId: 'app-1',
      applicationName: 'Example app',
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
    expect(html).toContain('Example app');
    expect(html).toContain('http://app');
    expect(html).toContain('Console error');
    expect(html).toContain('Problems found: 1');
    expect(html).toContain('Open the page');
    expect(html).not.toContain('Expected behaviour');
    expect(html).not.toContain('Screenshot evidence is unavailable');
    expect(html).not.toContain('Scan snapshot');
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
    expect(html).toContain('Expected behaviour');
    expect(html).toContain('Suggested fix');
    expect(html).not.toContain(`scans/${affectedUrl}`);
  });

  it('renders grouped occurrences, scan health and fix hints', () => {
    const html = renderReportHtml({
      scanId: 'scan-1',
      applicationId: 'app-1',
      applicationUrl: 'http://app',
      scanStatus: 'completed',
      failureReason: null,
      health: {
        available: true,
        state: 'issues_found',
        label: 'Issues Found',
        explanation:
          'This completed scan recorded 1 problem across 2 occurrences and no critical issues. This does not mean the application is free of bugs.',
        problemCount: 1,
        occurrenceCount: 2,
        criticalCount: 0,
      },
      verdict: 'ready_with_warnings',
      generatedAt: '2026-12-31T00:00:00.000Z',
      counts: {
        routes: 2,
        elements: 2,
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
      checks: { total: 2, passed: 0, failed: 2, potential: 0, untested: 0 },
      modules: [],
      findings: [
        {
          fingerprint: 'console.error:http://app/one',
          title: 'console.error failed for http://app/one.',
          severity: 'medium',
          classification: 'confirmed_defect',
          status: 'open',
          comparison: 'introduced',
          module: 'browser',
          source: 'Standard Detection',
          affectedUrl: 'http://app/one',
          occurrenceCount: 2,
          affectedUrls: ['http://app/one', 'http://app/two'],
          occurrences: [
            {
              id: 'finding-1',
              title: 'console.error failed for http://app/one.',
              affectedUrl: 'http://app/one',
              reproductionSteps: ['Open http://app/one'],
            },
            {
              id: 'finding-2',
              title: 'console.error failed for http://app/two.',
              affectedUrl: 'http://app/two',
              reproductionSteps: ['Open http://app/two'],
            },
          ],
          reproductionSteps: ['Open http://app/one'],
          suggestedFix: 'Suggestion: fix the recorded console error.',
          fixHint: {
            likelyRootCause: 'Recorded evidence supports this cause: inline style blocked by CSP.',
            causeConfidence: 'confirmed',
            explanation: 'The page recorded a Content Security Policy console error.',
            suggestedFix:
              'Remove the blocked inline style or script, or serve it with the recorded CSP nonce or hash.',
            codeExample: '.banner { display: block; }',
            codeExampleNote:
              'Example pattern only. This is not source code, a file path, or a line number from the scanned application.',
            verification:
              'Open http://app/one and confirm the recorded console error no longer appears, then re-scan.',
            source: 'standard',
          },
          evidence: [],
        },
      ],
      findingsBySeverity: { medium: [] },
      findingsByClassification: { confirmed_defect: [] },
      coverage: {
        routes: 2,
        elements: 2,
        maxPages: 2,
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

    expect(html).toContain('2 occurrences');
    expect(html).toContain('http://app/two');
    expect(html).toContain('Likely root cause');
    expect(html).toContain('inline style blocked by CSP');
    expect(html).toContain('Example pattern');
    expect(html).not.toContain('Scan health: Issues Found');
    expect(html).not.toContain('Cause confidence');
    expect(html).not.toContain('Standard Detection');
    expect(html).not.toContain('does not mean the application is free of bugs');
  });
});

describe('JSON report export', () => {
  it('keeps useful finding fields and drops internal metadata', () => {
    const exported = JSON.parse(
      serializeDeveloperReport(
        curateDeveloperReport({
          scanId: 'scan-1',
          applicationId: 'app-1',
          applicationName: 'Example app',
          applicationUrl: 'http://app',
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
              fingerprint: 'console.error:http://app',
              title: 'Console error',
              severity: 'medium',
              classification: 'confirmed_defect',
              status: 'open',
              comparison: 'introduced',
              module: 'browser',
              affectedUrl: 'http://app',
              expectedBehavior: 'The page should load without console errors.',
              actualBehavior: 'Console errors on http://app.',
              reproductionSteps: ['Open http://app'],
              evidence: [
                {
                  id: 'shot-1',
                  type: 'screenshot',
                  relativePath: 'scan-1/page.png',
                  sha256: 'abc',
                  available: true,
                },
              ],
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
        } as ScanReportResponse),
      ),
    ) as {
      application: { name: string; url: string };
      findings: Array<Record<string, unknown>>;
    };

    expect(exported.application).toEqual({ name: 'Example app', url: 'http://app' });
    expect(exported.findings[0]).toMatchObject({
      title: 'Console error',
      severity: 'medium',
      affectedUrl: 'http://app',
      expectedBehavior: 'The page should load without console errors.',
      actualBehavior: 'Console errors on http://app.',
      reproductionSteps: ['Open http://app'],
      evidence: [{ type: 'screenshot' }],
    });
    expect(exported.findings[0]).not.toHaveProperty('fingerprint');
    expect(JSON.stringify(exported)).not.toContain('scan-1');
    expect(JSON.stringify(exported)).not.toContain('relativePath');
    expect(JSON.stringify(exported)).not.toContain('sha256');
  });
});
