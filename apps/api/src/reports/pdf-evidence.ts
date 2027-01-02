import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolveStoredEvidenceFile } from '../browser/evidence-files.js';
import { evidenceFileName, sanitizeToken } from '../findings/evidence-match.js';
import type { HtmlReportEvidence, HtmlScanReport } from './html.js';
import type { ReportFinding, ScanReportResponse } from './report.types.js';

const MAX_PDF_IMAGE_BYTES = 8 * 1024 * 1024;

export type PdfStoredEvidence = {
  id: string;
  type: string;
  relativePath: string;
  sha256: string;
  contentType: string;
};

export function withPdfEvidenceImages(
  report: ScanReportResponse,
  storedEvidence: PdfStoredEvidence[],
): HtmlScanReport {
  return {
    ...report,
    findings: report.findings.map((finding) => ({
      ...finding,
      evidence: pdfEvidenceForFinding(finding, storedEvidence),
    })),
  };
}

function pdfEvidenceForFinding(
  finding: ReportFinding,
  storedEvidence: PdfStoredEvidence[],
): HtmlReportEvidence[] {
  const evidence: HtmlReportEvidence[] = [];
  const seen = new Set<string>();

  for (const item of finding.evidence) {
    evidence.push(toPdfEvidence(item));
    seen.add(item.relativePath);
  }

  for (const item of associatedScreenshots(finding, storedEvidence)) {
    if (seen.has(item.relativePath)) {
      continue;
    }
    evidence.push(toPdfEvidence(item));
    seen.add(item.relativePath);
  }

  return evidence;
}

function associatedScreenshots(
  finding: ReportFinding,
  storedEvidence: PdfStoredEvidence[],
): PdfStoredEvidence[] {
  const screenshots = storedEvidence.filter(isStoredScreenshot);
  const selected: PdfStoredEvidence[] = [];
  const seen = new Set<string>();

  for (const url of findingUrls(finding)) {
    for (const fileName of screenshotFileNamesForUrl(finding.fingerprint, url)) {
      const match = screenshots.find((item) => evidenceFileName(item.relativePath) === fileName);
      if (match === undefined || seen.has(match.relativePath)) {
        continue;
      }
      selected.push(match);
      seen.add(match.relativePath);
    }
  }

  return selected;
}

function findingUrls(finding: ReportFinding): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const url of [
    ...(finding.affectedUrls ?? []),
    finding.affectedUrl,
    ...(finding.occurrences ?? []).map((item) => item.affectedUrl),
  ]) {
    if (!url || seen.has(url)) {
      continue;
    }
    seen.add(url);
    urls.push(url);
  }
  return urls;
}

function screenshotFileNamesForUrl(fingerprint: string, url: string): string[] {
  const [checkId = '', ...targetParts] = fingerprint.split(':');
  const target = targetParts.join(':') || url;
  return [
    browserScreenshotFileName(`page-${url}`),
    prefixedScreenshotFileName('a11y-', url),
    prefixedScreenshotFileName('perf-', url),
    checkScreenshotFileName(checkId, target),
    checkScreenshotFileName(checkId, url),
  ];
}

function browserScreenshotFileName(name: string): string {
  return `${sanitizeToken(name).slice(0, 80)}.png`;
}

function prefixedScreenshotFileName(prefix: 'a11y-' | 'perf-', url: string): string {
  return `${prefix}${sanitizeToken(url).slice(0, 80)}.png`;
}

function checkScreenshotFileName(checkId: string, target: string): string {
  const sanitizedTarget = sanitizeToken(target);
  const suffix =
    sanitizedTarget.length > 80
      ? `-${createHash('sha256').update(target).digest('hex').slice(0, 8)}`
      : '';
  return `${checkId}-${sanitizedTarget.slice(0, 80)}${suffix}.png`;
}

function isStoredScreenshot(item: PdfStoredEvidence): boolean {
  return item.type === 'screenshot' || item.contentType.startsWith('image/');
}

function toPdfEvidence(item: ReportFinding['evidence'][number]): HtmlReportEvidence {
  try {
    const stored = resolveStoredEvidenceFile(item.relativePath);
    if (stored === null) {
      return { ...item, available: false };
    }

    const contents = readFileSync(stored.absolutePath);
    const imageType = detectImageContentType(contents);
    if (imageType === null) {
      // JSON snapshots and other non-image evidence stay as labelled records.
      return { ...item, available: true };
    }
    if (contents.byteLength > MAX_PDF_IMAGE_BYTES) {
      return { ...item, available: false };
    }

    return {
      ...item,
      available: true,
      contentType: imageType,
      previewDataUri: `data:${imageType};base64,${contents.toString('base64')}`,
    };
  } catch {
    return { ...item, available: false };
  }
}

function detectImageContentType(contents: Buffer): string | null {
  if (
    contents.length >= 8 &&
    contents[0] === 0x89 &&
    contents[1] === 0x50 &&
    contents[2] === 0x4e &&
    contents[3] === 0x47
  ) {
    return 'image/png';
  }
  if (
    contents.length >= 3 &&
    contents[0] === 0xff &&
    contents[1] === 0xd8 &&
    contents[2] === 0xff
  ) {
    return 'image/jpeg';
  }
  if (
    contents.length >= 6 &&
    contents[0] === 0x47 &&
    contents[1] === 0x49 &&
    contents[2] === 0x46 &&
    contents[3] === 0x38
  ) {
    return 'image/gif';
  }
  if (
    contents.length >= 12 &&
    contents.toString('ascii', 0, 4) === 'RIFF' &&
    contents.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}
