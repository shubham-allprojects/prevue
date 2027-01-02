import {
  curateDeveloperReport,
  type CurateReportOptions,
  type DeveloperFinding,
  type DeveloperReport,
  type ExportSourceReport,
} from './report-export.js';
import type { ReportFinding, ScanReportResponse } from './report.types.js';

export type HtmlReportEvidence = ReportFinding['evidence'][number] & {
  previewDataUri?: string;
};

export type HtmlScanReport = Omit<ScanReportResponse, 'findings'> & {
  findings: Array<Omit<ReportFinding, 'evidence'> & { evidence: HtmlReportEvidence[] }>;
};

export function renderReportHtml(
  report: HtmlScanReport | ScanReportResponse | ExportSourceReport,
  options: CurateReportOptions = {},
): string {
  const curated = curateDeveloperReport(report, { ...options, includeScreenshotData: true });
  return renderDeveloperReportHtml(curated);
}

function renderDeveloperReportHtml(report: DeveloperReport): string {
  const applicationName = report.application.name;
  const findings = report.findings.map((finding, index) => renderFinding(finding, index + 1)).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Prevue fix report</title>
  <style>
    :root { color-scheme: light; }
    * { box-sizing: border-box; }
    html, body { background: #fff; color: #1b1b1b; }
    body {
      font-family: "Segoe UI", system-ui, sans-serif;
      line-height: 1.45;
      margin: 0 auto;
      max-width: 860px;
      padding: 28px 20px 40px;
    }
    h1, h2, h3, h4 { line-height: 1.25; margin: 0 0 8px; }
    h1 { font-size: 1.7rem; }
    h2 { font-size: 1.2rem; margin-top: 28px; }
    h3 { font-size: 1.05rem; }
    h4 { font-size: 0.95rem; margin-top: 12px; }
    p, li, dd { overflow-wrap: anywhere; word-break: break-word; }
    p { margin: 0 0 8px; }
    ul, ol { margin: 0 0 8px; padding-left: 1.2rem; }
    header { border-bottom: 1px solid #d7d7d7; margin-bottom: 20px; padding-bottom: 16px; }
    .meta { color: #444; }
    .summary { margin-top: 10px; }
    article {
      border: 1px solid #d7d7d7;
      border-radius: 8px;
      margin: 0 0 16px;
      padding: 14px 16px 8px;
    }
    .finding-meta { color: #444; margin-bottom: 10px; }
    img {
      border: 1px solid #ddd;
      display: block;
      height: auto;
      margin: 8px 0 12px;
      max-width: 100%;
    }
    pre {
      background: #f6f6f6;
      overflow-wrap: anywhere;
      padding: 10px 12px;
      white-space: pre-wrap;
    }
    @media (max-width: 640px) {
      body { padding: 16px 12px 28px; }
      article { padding: 12px; }
    }
  </style>
</head>
<body>
  <header>
    <h1>Prevue fix report</h1>
    ${applicationName ? `<p class="meta">Application: ${escapeHtml(applicationName)}</p>` : ''}
    <p class="meta">URL: ${escapeHtml(report.application.url)}</p>
    ${report.scan.scannedAt ? `<p class="meta">Scan date: ${escapeHtml(formatScanDate(report.scan.scannedAt))}</p>` : ''}
    <p class="meta">Scan status: ${escapeHtml(capitalize(report.scan.status))}</p>
    <p class="summary">${escapeHtml(report.scan.summary)}</p>
    ${
      report.scan.failureReason
        ? `<p>The scan did not complete: ${escapeHtml(report.scan.failureReason)}</p>`
        : ''
    }
    <p>Problems found: ${report.findingsSummary.total}. ${escapeHtml(severityLine(report.findingsSummary.bySeverity))}</p>
  </header>
  <h2>Findings</h2>
  ${report.findings.length === 0 ? '<p>No problems were recorded.</p>' : findings}
</body>
</html>`;
}

function renderFinding(finding: DeveloperFinding, index: number): string {
  const meta = [
    capitalize(finding.severity),
    finding.affectedUrl,
    finding.occurrenceCount ? `${finding.occurrenceCount} occurrences` : undefined,
  ]
    .filter((item): item is string => Boolean(item))
    .map((item) => escapeHtml(item))
    .join(' · ');

  return `<article>
    <h3>${index}. ${escapeHtml(finding.title)}</h3>
    <p class="finding-meta">${meta}</p>
    ${finding.explanation ? `<p>${escapeHtml(finding.explanation)}</p>` : ''}
    ${renderUrlList(finding.affectedUrls)}
    ${renderOccurrences(finding)}
    ${renderSection('Expected behaviour', finding.expectedBehavior)}
    ${renderSection('Actual behaviour', finding.actualBehavior)}
    ${renderSteps(finding.reproductionSteps)}
    ${renderSection('Likely root cause', finding.likelyRootCause)}
    ${renderSection('Suggested fix', finding.suggestedFix)}
    ${
      finding.examplePattern
        ? `<h4>Example pattern</h4><pre>${escapeHtml(finding.examplePattern)}</pre>`
        : ''
    }
    ${renderSection('Verification', finding.verification)}
    ${renderEvidence(finding)}
  </article>`;
}

function renderUrlList(urls: string[] | undefined): string {
  if (!urls || urls.length <= 1) {
    return '';
  }
  return `<h4>Affected URLs</h4><ul>${urls.map((url) => `<li>${escapeHtml(url)}</li>`).join('')}</ul>`;
}

function renderOccurrences(finding: DeveloperFinding): string {
  if (!finding.occurrences || finding.occurrences.length === 0) {
    return '';
  }
  const items = finding.occurrences
    .map((item) => {
      const url = item.url ? escapeHtml(item.url) : '';
      const actual = item.actualBehavior ? escapeHtml(item.actualBehavior) : '';
      if (url && actual) {
        return `<li>${url}: ${actual}</li>`;
      }
      return `<li>${url || actual}</li>`;
    })
    .join('');
  return `<h4>Occurrences</h4><ul>${items}</ul>`;
}

function renderSection(title: string, value: string | undefined): string {
  return value ? `<h4>${title}</h4><p>${escapeHtml(value)}</p>` : '';
}

function renderSteps(steps: string[] | undefined): string {
  if (!steps || steps.length === 0) {
    return '';
  }
  return `<h4>Steps to reproduce</h4><ol>${steps.map((step) => `<li>${escapeHtml(step)}</li>`).join('')}</ol>`;
}

function renderEvidence(finding: DeveloperFinding): string {
  const screenshots = (finding.evidence ?? []).filter((item) => item.screenshot);
  if (screenshots.length === 0) {
    return '';
  }
  return `<h4>Evidence</h4>${screenshots
    .map(
      (item) =>
        `<p><img src="${escapeHtml(item.screenshot ?? '')}" alt="Screenshot of the affected page" /></p>`,
    )
    .join('')}`;
}

function severityLine(bySeverity: Record<string, number>): string {
  const parts = Object.entries(bySeverity).map(
    ([severity, count]) => `${count} ${severity}`,
  );
  return parts.length > 0 ? parts.join(', ') : '';
}

function formatScanDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'UTC',
  });
}

function capitalize(value: string): string {
  return value.length === 0 ? value : value.charAt(0).toUpperCase() + value.slice(1);
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
