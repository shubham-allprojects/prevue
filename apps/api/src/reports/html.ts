import { compactFailureReason } from '../scans/scan-failure.js';
import type { ReportFinding, ScanReportResponse } from './report.types.js';

export type HtmlReportEvidence = ReportFinding['evidence'][number] & {
  previewDataUri?: string;
};

export type HtmlScanReport = Omit<ScanReportResponse, 'findings'> & {
  findings: Array<Omit<ReportFinding, 'evidence'> & { evidence: HtmlReportEvidence[] }>;
};

const INTERNAL_ID = /\b[a-z0-9]{20,}\b/gi;
const CHECK_ID = /\b[a-z][a-z0-9]*(?:\.[a-z0-9_-]+)+\b/gi;
const PROTECTED_TEXT = /https?:\/\/[^\s]+|\b(?:sha256|nonce)-[A-Za-z0-9+/=]+/gi;

// Keep recorded URLs and CSP tokens intact. Replacing ids inside them invents addresses.
function replaceOutsideProtectedText(text: string, replace: (value: string) => string): string {
  const tokens: string[] = [];
  const masked = text.replace(PROTECTED_TEXT, (token) => {
    tokens.push(token);
    return `@@TOK${tokens.length - 1}@@`;
  });
  return replace(masked).replace(
    /@@TOK(\d+)@@/g,
    (_, index: string) => tokens[Number(index)] ?? '',
  );
}

export function renderReportHtml(report: HtmlScanReport | ScanReportResponse): string {
  const applicationUrl = report.applicationUrl ?? 'Scanned application';
  const findingSections = report.findings.map((finding) => renderFinding(finding)).join('');
  const problemCount = report.findings.length;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Prevue fix report</title>
  <style>
    html, body { background: #fff; color: #111; color-scheme: light; }
    body { font-family: sans-serif; margin: 24px; }
    h1, h2, h3 { margin-top: 24px; }
    article { border: 1px solid #ccc; padding: 12px 16px; margin-bottom: 16px; }
    img { max-width: 100%; height: auto; border: 1px solid #ddd; }
    .muted { color: #555; }
  </style>
</head>
<body>
  <h1>Prevue fix report</h1>
  <p>Application: ${escapeHtml(applicationUrl)}</p>
  <p>Scan status: ${escapeHtml(report.scanStatus)}. Browser: ${escapeHtml(report.browser ?? 'Not recorded')}.</p>
  <p>Problems found: ${problemCount}.</p>
  <h2>Scan snapshot</h2>
  <ul>
    <li>Routes: ${report.counts.routes}</li>
    <li>Elements: ${report.counts.elements}</li>
    <li>Checks: ${report.counts.testResults}</li>
    <li>Findings: ${report.counts.findings}</li>
  </ul>
  ${renderHealth(report)}
  ${report.failureReason ? `<p>The scan did not complete: ${escapeHtml(compactFailureReason(report.failureReason))}</p>` : ''}
  <h2>Problems</h2>
  ${problemCount === 0 ? '<p>No problems were recorded.</p>' : findingSections}
</body>
</html>`;
}

function renderHealth(report: HtmlScanReport | ScanReportResponse): string {
  if (!report.health) {
    return '';
  }
  if (!report.health.available || !report.health.label) {
    return `<p>${escapeHtml(report.health.explanation)}</p>`;
  }
  return `<p>Scan health: ${escapeHtml(report.health.label)}. ${escapeHtml(report.health.explanation)}</p>`;
}

function renderOccurrences(finding: HtmlScanReport['findings'][number]): string {
  const count = finding.occurrenceCount ?? 1;
  const urls = finding.affectedUrls ?? [];
  const occurrenceLines =
    finding.occurrences?.map((item) => item.affectedUrl ?? item.title).filter(Boolean) ?? [];
  return `<p>Occurrences: ${count}</p>
    ${urls.length > 0 ? `<p>Affected URLs:</p>${renderList(urls)}` : ''}
    ${occurrenceLines.length > 1 ? `<p>Occurrence details:</p>${renderList(occurrenceLines)}` : ''}`;
}

function renderFixHint(finding: HtmlScanReport['findings'][number]): string {
  const hint = finding.fixHint;
  if (!hint) {
    return `<h4>Suggested fix</h4>
    <p>${escapeHtml(displayText(finding.suggestedFix ?? 'No suggested fix was recorded.', finding.affectedUrl))}</p>`;
  }
  return `<h4>Likely root cause</h4>
    <p>${escapeHtml(displayText(hint.likelyRootCause, finding.affectedUrl))}</p>
    <p>Cause confidence: ${escapeHtml(hint.causeConfidence)}</p>
    <h4>Explanation</h4>
    <p>${escapeHtml(displayText(hint.explanation, finding.affectedUrl))}</p>
    <h4>Suggested fix</h4>
    <p>${escapeHtml(displayText(hint.suggestedFix, finding.affectedUrl))}</p>
    ${
      hint.codeExample
        ? `<h4>Example pattern</h4><pre>${escapeHtml(hint.codeExample)}</pre><p class="muted">${escapeHtml(hint.codeExampleNote ?? '')}</p>`
        : ''
    }
    <h4>Verification</h4>
    <p>${escapeHtml(displayText(hint.verification, finding.affectedUrl))}</p>`;
}

function renderFinding(finding: HtmlScanReport['findings'][number]): string {
  const title = displayText(finding.title, finding.affectedUrl);
  const screenshots = finding.evidence
    .filter((item) => item.previewDataUri)
    .map(
      (item) =>
        `<p><img src="${escapeHtml(item.previewDataUri ?? '')}" alt="Screenshot of the affected page" /></p>`,
    )
    .join('');
  const otherEvidence = finding.evidence
    .filter((item) => !item.previewDataUri)
    .map(
      (item) =>
        `<li>${escapeHtml(evidenceLabel(item.type))}${item.available === false ? ' (unavailable)' : ''}</li>`,
    )
    .join('');

  return `<article>
    <h3>${escapeHtml(title)}</h3>
    <p>Severity: ${escapeHtml(finding.severity)}</p>
    <p>Source: ${escapeHtml(finding.source ?? (finding.module === 'ai' ? 'AI Discovered' : 'Standard Detection'))}</p>
    <p>Affected URL: ${escapeHtml(finding.affectedUrl ?? 'Not recorded.')}</p>
    ${renderOccurrences(finding)}
    <p>${escapeHtml(displayText(finding.description ?? finding.title, finding.affectedUrl))}</p>
    <h4>Steps to reproduce</h4>
    ${renderList(finding.reproductionSteps.map((step) => displayText(step, finding.affectedUrl)))}
    <h4>Expected behaviour</h4>
    <p>${escapeHtml(displayText(finding.expectedBehavior ?? 'Expected behaviour was not recorded.', finding.affectedUrl))}</p>
    <h4>Actual behaviour</h4>
    <p>${escapeHtml(displayText(finding.actualBehavior ?? 'Actual behaviour was not recorded.', finding.affectedUrl))}</p>
    ${renderFixHint(finding)}
    <h4>Evidence</h4>
    ${
      screenshots.length === 0
        ? '<p>Screenshot evidence is unavailable for this finding.</p>'
        : screenshots
    }
    ${otherEvidence.length > 0 ? `<ul>${otherEvidence}</ul>` : ''}
  </article>`;
}

function displayText(value: string, affectedUrl?: string | null): string {
  const text = value
    .replace(/Screenshot stored at \S+/gi, '')
    .replace(/\S+\.png\b/gi, '')
    .replace(/\s*Recorded fact:\s*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return replaceOutsideProtectedText(text, (masked) => {
    INTERNAL_ID.lastIndex = 0;
    let next = masked.replace(
      INTERNAL_ID,
      affectedUrl && affectedUrl.length > 0 ? affectedUrl : 'this page',
    );
    CHECK_ID.lastIndex = 0;
    next = next.replace(CHECK_ID, (checkId) =>
      checkId.includes('_') || checkId.split('.').length > 2 ? humanizeCheckId(checkId) : checkId,
    );
    return next
      .replace(/\bfailed for\b/gi, 'on')
      .replace(/\bfailed on\b/gi, 'on')
      .replace(/\breported a potential issue for\b/gi, 'may have a problem on')
      .replace(/\s{2,}/g, ' ')
      .trim();
  });
}

function humanizeCheckId(checkId: string): string {
  const last = checkId.split('.').pop() ?? checkId;
  const words = last.replaceAll('_', ' ').replaceAll('-', ' ').trim();
  if (words.length === 0) {
    return checkId;
  }
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function evidenceLabel(type: string): string {
  if (type === 'screenshot') return 'Screenshot';
  if (type === 'console') return 'Console output';
  if (type === 'network') return 'Network record';
  if (type === 'snapshot') return 'Page snapshot';
  if (type === 'api_exchange') return 'API exchange';
  if (type === 'correlation') return 'Related failure';
  return 'Evidence';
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
