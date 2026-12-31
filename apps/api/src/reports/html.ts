import type { ScanReportResponse } from './report.types.js';

export function renderReportHtml(report: ScanReportResponse): string {
  const moduleRows = report.modules
    .map(
      (module) => `<tr>
        <td>${escapeHtml(module.id)}</td>
        <td>${escapeHtml(module.status)}</td>
        <td>${module.checks.total}</td>
        <td>${module.checks.passed}</td>
        <td>${module.checks.failed}</td>
        <td>${module.checks.potential}</td>
        <td>${module.checks.untested}</td>
      </tr>`,
    )
    .join('');

  const findingRows = report.findings
    .map(
      (finding) => `<tr>
        <td>${escapeHtml(finding.fingerprint)}</td>
        <td>${escapeHtml(finding.module)}</td>
        <td>${escapeHtml(finding.severity)}</td>
        <td>${escapeHtml(finding.classification)}</td>
        <td>${escapeHtml(finding.status)}</td>
        <td>${escapeHtml(finding.comparison ?? '')}</td>
        <td>${escapeHtml(finding.reproductionSteps.join(' '))}</td>
        <td>${escapeHtml(finding.evidence.map((item) => item.relativePath).join(', ') || 'none')}</td>
      </tr>`,
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Prevue scan report ${escapeHtml(report.scanId)}</title>
  <style>
    body { font-family: sans-serif; margin: 24px; color: #111; }
    table { border-collapse: collapse; width: 100%; margin-bottom: 24px; }
    th, td { border: 1px solid #ccc; padding: 6px 8px; text-align: left; vertical-align: top; }
    h1, h2 { margin-top: 24px; }
  </style>
</head>
<body>
  <h1>Prevue scan report</h1>
  <p>Scan ${escapeHtml(report.scanId)} for application ${escapeHtml(report.applicationId)}</p>
  <p>Status: ${escapeHtml(report.scanStatus)}. Verdict: ${escapeHtml(report.verdict)}</p>
  <p>${escapeHtml(report.readiness.disclaimer)}</p>
  <h2>Readiness blockers</h2>
  ${renderList(report.readiness.blockers)}
  <h2>Warnings</h2>
  ${renderList(report.readiness.warnings)}
  <h2>Limitations</h2>
  ${renderList(report.readiness.limitations)}
  <h2>Check totals</h2>
  <p>Total ${report.checks.total}, passed ${report.checks.passed}, failed ${report.checks.failed}, potential ${report.checks.potential}, untested ${report.checks.untested}</p>
  <h2>Modules</h2>
  <table>
    <thead><tr><th>Module</th><th>Status</th><th>Total</th><th>Passed</th><th>Failed</th><th>Potential</th><th>Untested</th></tr></thead>
    <tbody>${moduleRows}</tbody>
  </table>
  <h2>Coverage gaps</h2>
  ${renderList([
    ...report.coverage.uncoveredRoutes.map((item) => `Route not tested: ${item}`),
    ...report.coverage.untestedElements.map((item) => `Element not tested: ${item}`),
    ...report.coverage.untestedAreas.map((item) => `Untested area: ${item}`),
  ])}
  <h2>Findings</h2>
  <table>
    <thead><tr><th>Fingerprint</th><th>Module</th><th>Severity</th><th>Classification</th><th>Status</th><th>Comparison</th><th>Reproduction</th><th>Evidence</th></tr></thead>
    <tbody>${findingRows}</tbody>
  </table>
  <h2>Regression</h2>
  <p>Introduced ${report.regressionCounts.introduced}, persistent ${report.regressionCounts.persistent}, resolved ${report.regressionCounts.resolved}, reopened ${report.regressionCounts.reopened}</p>
</body>
</html>`;
}

function renderList(items: string[]): string {
  if (items.length === 0) {
    return '<p>None.</p>';
  }
  return `<ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
