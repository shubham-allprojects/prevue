import { readFileSync } from 'node:fs';
import { resolveStoredEvidenceFile } from '../browser/evidence-files.js';
import type { FindingResponse } from '../findings/findings-response.types.js';
import type { HtmlReportEvidence, HtmlScanReport } from './html.js';
import type { ReportFinding, ScanReportResponse } from './report.types.js';

export function toReportFinding(finding: FindingResponse): ReportFinding {
  return {
    id: finding.id,
    fingerprint: finding.fingerprint,
    title: finding.title,
    description: finding.description,
    severity: finding.severity,
    classification: finding.classification,
    status: finding.status,
    comparison: finding.comparison,
    module: finding.module,
    source: finding.source === 'ai' ? 'AI Discovered' : 'Standard Detection',
    affectedUrl: finding.affectedUrl,
    expectedBehavior: finding.expectedBehavior,
    actualBehavior: finding.actualBehavior,
    probableRootCause: finding.probableRootCause,
    suggestedFix: finding.suggestedFix,
    assumptions: finding.assumptions,
    evidenceNotes: finding.evidenceNotes,
    reproductionSteps: finding.reproductionSteps,
    occurrenceCount: finding.occurrenceCount ?? 1,
    affectedUrls: finding.affectedUrls ?? (finding.affectedUrl ? [finding.affectedUrl] : []),
    occurrences: finding.occurrences?.map((item) => ({
      id: item.id,
      title: item.title,
      affectedUrl: item.affectedUrl,
      reproductionSteps: item.reproductionSteps,
      actualBehavior: item.actualBehavior,
    })),
    fixHint: finding.fixHint,
    evidence: finding.evidence.map((item) => ({
      id: item.id,
      type: item.type,
      relativePath: item.relativePath,
      sha256: item.sha256,
      contentType: item.contentType,
      available: item.available,
      fileUrl: item.fileUrl,
    })),
  };
}

export function withEmbeddedScreenshots(report: ScanReportResponse): HtmlScanReport {
  return {
    ...report,
    findings: report.findings.map((finding) => ({
      ...finding,
      evidence: finding.evidence.map((item) => toHtmlEvidence(item)),
    })),
  };
}

function toHtmlEvidence(item: ReportFinding['evidence'][number]): HtmlReportEvidence {
  const stored = resolveStoredEvidenceFile(item.relativePath);
  const available = stored !== null;
  if (
    !available ||
    stored === null ||
    stored.byteSize > 2 * 1024 * 1024 ||
    !(item.contentType ?? '').startsWith('image/')
  ) {
    return { ...item, available };
  }

  const contents = readFileSync(stored.absolutePath);
  return {
    ...item,
    available: true,
    previewDataUri: `data:${item.contentType};base64,${contents.toString('base64')}`,
  };
}
