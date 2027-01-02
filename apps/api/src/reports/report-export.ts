import { compactFailureReason } from '../scans/scan-failure.js';
import type { ReportFinding, ScanReportResponse } from './report.types.js';

export type ExportEvidence = ReportFinding['evidence'][number] & {
  previewDataUri?: string;
};

export type ExportFinding = Omit<ReportFinding, 'evidence'> & {
  evidence: ExportEvidence[];
};

export type ExportSourceReport = Omit<ScanReportResponse, 'findings'> & {
  findings: ExportFinding[];
};

export type DeveloperEvidence = {
  type: string;
  screenshot?: string;
};

export type DeveloperOccurrence = {
  url?: string;
  actualBehavior?: string;
};

export type DeveloperFinding = {
  title: string;
  severity: string;
  explanation?: string;
  affectedUrl?: string;
  occurrenceCount?: number;
  affectedUrls?: string[];
  occurrences?: DeveloperOccurrence[];
  expectedBehavior?: string;
  actualBehavior?: string;
  reproductionSteps?: string[];
  likelyRootCause?: string;
  suggestedFix?: string;
  examplePattern?: string;
  verification?: string;
  evidence?: DeveloperEvidence[];
};

export type DeveloperReport = {
  application: {
    name?: string;
    url: string;
  };
  scan: {
    status: string;
    scannedAt?: string;
    summary: string;
    failureReason?: string;
  };
  findingsSummary: {
    total: number;
    bySeverity: Record<string, number>;
  };
  findings: DeveloperFinding[];
};

export type CurateReportOptions = {
  scannedAt?: string | null;
  includeScreenshotData?: boolean;
};

const INTERNAL_ID = /\b[a-z0-9]{20,}\b/gi;
const CHECK_ID = /\b[a-z][a-z0-9]*(?:\.[a-z0-9_-]+)+\b/gi;
const PROTECTED_TEXT = /https?:\/\/[^\s]+|\b(?:sha256|nonce)-[A-Za-z0-9+/=]+/gi;
const SEVERITY_ORDER = ['critical', 'high', 'medium', 'low', 'informational'];
const PLACEHOLDER_TEXT =
  /^(?:not recorded\.?|none\.?|expected behaviour was not recorded\.?|actual behaviour was not recorded\.?|no suggested fix was recorded\.?|no recorded observation was available\.?)$/i;
const GENERIC_EVIDENCE_NOTE =
  /^(?:recorded snapshot\b.*|no additional recorded observation was available\.?)$/i;
const STORED_EVIDENCE_STEP = /^review the stored evidence for\b/i;

export function curateDeveloperReport(
  report: ExportSourceReport | ScanReportResponse,
  options: CurateReportOptions = {},
): DeveloperReport {
  const findings = report.findings.map((finding) =>
    curateFinding(finding, options.includeScreenshotData === true),
  );
  const bySeverity = countBySeverity(findings);
  const applicationUrl = report.applicationUrl?.trim() || 'Scanned application';
  const applicationName = usefulText(report.applicationName, applicationUrl);
  const scannedAt = options.scannedAt?.trim() || report.generatedAt || undefined;
  const failureReason = report.failureReason
    ? usefulText(compactFailureReason(report.failureReason), applicationUrl)
    : undefined;

  return omitEmpty({
    application: {
      name: applicationName,
      url: applicationUrl,
    },
    scan: {
      status: report.scanStatus,
      scannedAt,
      summary: scanSummary(report.scanStatus, applicationName, applicationUrl, findings.length, bySeverity),
      failureReason,
    },
    findingsSummary: {
      total: findings.length,
      bySeverity,
    },
    findings,
  }) as DeveloperReport;
}

export function serializeDeveloperReport(report: DeveloperReport): string {
  return `${JSON.stringify(omitEmpty(report), null, 2)}\n`;
}

export function displayText(value: string, affectedUrl?: string | null): string {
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

function curateFinding(finding: ExportFinding, includeScreenshotData: boolean): DeveloperFinding {
  const affectedUrl = usefulText(finding.affectedUrl, finding.affectedUrl);
  const title = usefulText(finding.title, affectedUrl) ?? 'Untitled finding';
  const actualBehavior = uniqueUsefulText(finding.actualBehavior, affectedUrl);
  const expectedBehavior = uniqueUsefulText(finding.expectedBehavior, affectedUrl);
  const explanation = findingExplanation(finding, title, actualBehavior, affectedUrl);
  const affectedUrls = uniqueUrls(finding);
  const occurrenceCount = finding.occurrenceCount ?? finding.occurrences?.length ?? 1;
  const occurrences = curateOccurrences(finding, actualBehavior);
  const reproductionSteps = curateSteps(finding.reproductionSteps, affectedUrl);
  const rootCause = curateRootCause(finding, title, actualBehavior, explanation, affectedUrl);
  const likelyRootCause = containedIn(actualBehavior, rootCause) ? undefined : rootCause;
  const suggestedFix = curateSuggestedFix(finding, affectedUrl);
  const examplePattern = usefulText(finding.fixHint?.codeExample, affectedUrl);
  const verification = uniqueUsefulText(finding.fixHint?.verification, affectedUrl);
  const evidence = curateEvidence(finding.evidence, includeScreenshotData);

  return omitEmpty({
    title,
    severity: finding.severity,
    explanation: distinctFrom(explanation, [title, actualBehavior]),
    affectedUrl,
    occurrenceCount: occurrenceCount > 1 ? occurrenceCount : undefined,
    affectedUrls: affectedUrls.length > 1 ? affectedUrls : undefined,
    occurrences,
    expectedBehavior: distinctFrom(expectedBehavior, [title, actualBehavior, explanation]),
    actualBehavior: distinctFrom(actualBehavior, [title, explanation]),
    reproductionSteps,
    likelyRootCause: distinctFrom(likelyRootCause, [title, actualBehavior, explanation]),
    suggestedFix,
    examplePattern,
    verification: distinctFrom(verification, reproductionSteps ?? []),
    evidence,
  }) as DeveloperFinding;
}

function findingExplanation(
  finding: ExportFinding,
  title: string,
  actualBehavior: string | undefined,
  affectedUrl: string | undefined,
): string | undefined {
  const description = stripRecordedFact(uniqueUsefulText(finding.description, affectedUrl), actualBehavior);
  if (description && !sameText(description, title)) {
    return description;
  }

  const hintExplanation = stripManualVerification(
    stripRecordedFact(uniqueUsefulText(finding.fixHint?.explanation, affectedUrl), actualBehavior),
  );
  if (hintExplanation && !sameText(hintExplanation, title) && !sameText(hintExplanation, description)) {
    return hintExplanation;
  }
  return undefined;
}

function curateOccurrences(
  finding: ExportFinding,
  findingActual: string | undefined,
): DeveloperOccurrence[] | undefined {
  const occurrences = finding.occurrences ?? [];
  if (occurrences.length <= 1) {
    return undefined;
  }

  const curated = occurrences
    .map((item) => ({
      url: usefulText(item.affectedUrl, item.affectedUrl),
      actualBehavior: distinctFrom(uniqueUsefulText(item.actualBehavior, item.affectedUrl), [
        findingActual,
      ]),
    }))
    .filter((item) => Boolean(item.url || item.actualBehavior))
    .map((item) => ({
      ...(item.url ? { url: item.url } : {}),
      ...(item.actualBehavior ? { actualBehavior: item.actualBehavior } : {}),
    }));

  const uniqueActuals = new Set(
    curated.map((item) => item.actualBehavior).filter((value): value is string => Boolean(value)),
  );
  if (uniqueActuals.size === 0) {
    return undefined;
  }
  return curated.filter((item) => item.actualBehavior);
}

function curateSteps(steps: string[] | undefined, affectedUrl: string | undefined): string[] | undefined {
  const curated = uniqueList(
    (steps ?? [])
      .map((step) => uniqueUsefulText(step, affectedUrl))
      .filter((step): step is string => typeof step === 'string' && !STORED_EVIDENCE_STEP.test(step)),
  );
  return curated.length > 0 ? curated : undefined;
}

function curateRootCause(
  finding: ExportFinding,
  title: string,
  actualBehavior: string | undefined,
  explanation: string | undefined,
  affectedUrl: string | undefined,
): string | undefined {
  const confidence = finding.fixHint?.causeConfidence;
  if (confidence === 'uncertain') {
    return undefined;
  }

  const source =
    finding.fixHint?.likelyRootCause ??
    (finding.classification === 'confirmed_defect' ? finding.probableRootCause : undefined);
  let text = uniqueUsefulText(source, affectedUrl);
  if (!text) {
    return undefined;
  }

  text = text
    .replace(/^Recorded evidence supports this cause:\s*/i, '')
    .replace(/^Possible cause based on recorded evidence:\s*/i, '')
    .replace(/^Possible cause, not confirmed:\s*/i, '')
    .replace(/^.+ failed according to recorded evidence:\s*/i, '')
    .replace(/^.+ is a potential issue based on recorded evidence:\s*/i, '')
    .trim();
  text = uniqueUsefulText(text, affectedUrl) ?? '';
  if (
    text.length === 0 ||
    GENERIC_EVIDENCE_NOTE.test(text) ||
    /not enough to identify a cause/i.test(text)
  ) {
    return undefined;
  }
  if (confidence === 'possible' && (sameText(text, actualBehavior) || sameText(text, title))) {
    return undefined;
  }
  return distinctFrom(text, [title, actualBehavior, explanation]);
}

function curateSuggestedFix(finding: ExportFinding, affectedUrl: string | undefined): string | undefined {
  for (const raw of [finding.fixHint?.suggestedFix, finding.suggestedFix]) {
    const text = uniqueUsefulText(raw?.replace(/^Suggestion:\s*/i, ''), affectedUrl);
    if (text && !isGenericSuggestedFix(text)) {
      return text;
    }
  }
  return undefined;
}

function curateEvidence(
  evidence: ExportEvidence[],
  includeScreenshotData: boolean,
): DeveloperEvidence[] | undefined {
  const curated: DeveloperEvidence[] = [];
  const seenScreenshots = new Set<string>();
  const seenTypes = new Set<string>();

  for (const item of evidence) {
    if (item.type === 'screenshot' || item.previewDataUri) {
      if (item.available === false) {
        continue;
      }
      if (includeScreenshotData) {
        if (!item.previewDataUri || seenScreenshots.has(item.previewDataUri)) {
          continue;
        }
        seenScreenshots.add(item.previewDataUri);
        curated.push({ type: 'screenshot', screenshot: item.previewDataUri });
        continue;
      }
      if (seenTypes.has('screenshot')) {
        continue;
      }
      seenTypes.add('screenshot');
      curated.push({ type: 'screenshot' });
      continue;
    }

    // Non-image records have no readable content in the export, so they stay out.
    continue;
  }

  return curated.length > 0 ? curated : undefined;
}

function uniqueUrls(finding: ExportFinding): string[] {
  return uniqueList(
    [
      ...(finding.affectedUrls ?? []),
      finding.affectedUrl,
      ...(finding.occurrences ?? []).map((item) => item.affectedUrl),
    ].filter((url): url is string => Boolean(url && url.trim())),
  );
}

function countBySeverity(findings: DeveloperFinding[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const finding of findings) {
    counts[finding.severity] = (counts[finding.severity] ?? 0) + 1;
  }
  return Object.fromEntries(
    Object.entries(counts).sort(([left], [right]) => severityRank(left) - severityRank(right)),
  );
}

function severityRank(severity: string): number {
  const index = SEVERITY_ORDER.indexOf(severity);
  return index === -1 ? SEVERITY_ORDER.length : index;
}

function scanSummary(
  status: string,
  applicationName: string | undefined,
  applicationUrl: string,
  total: number,
  bySeverity: Record<string, number>,
): string {
  const target = applicationName ? `${applicationName} (${applicationUrl})` : applicationUrl;
  const severityText = Object.entries(bySeverity)
    .map(([severity, count]) => `${count} ${severity}`)
    .join(', ');
  const findingsText =
    total === 0
      ? 'no findings'
      : `${total} finding${total === 1 ? '' : 's'}${severityText ? `: ${severityText}` : ''}`;
  return `${capitalize(status)} scan of ${target} recorded ${findingsText}.`;
}

function usefulText(value: string | null | undefined, affectedUrl?: string | null): string | undefined {
  if (!value) {
    return undefined;
  }
  const text = displayText(value, affectedUrl);
  if (text.length === 0 || PLACEHOLDER_TEXT.test(text)) {
    return undefined;
  }
  const withoutEmptyObservation = text
    .replace(/\s*No additional recorded observation was available\.?/gi, '')
    .trim();
  return withoutEmptyObservation.length > 0 ? withoutEmptyObservation : undefined;
}

function uniqueUsefulText(
  value: string | null | undefined,
  affectedUrl?: string | null,
): string | undefined {
  const text = usefulText(value, affectedUrl);
  return text ? dedupeSentences(text) : undefined;
}

function stripRecordedFact(value: string | undefined, actualBehavior: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }
  const stripped = value.replace(/\s*Recorded fact:\s*.+$/i, '').trim();
  if (stripped.length === 0) {
    return undefined;
  }
  if (actualBehavior && sameText(stripped, actualBehavior)) {
    return undefined;
  }
  return stripped;
}

function stripManualVerification(value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }
  const stripped = value.replace(/\s*This still needs manual verification\.?$/i, '').trim();
  return stripped.length > 0 ? stripped : undefined;
}

function distinctFrom(value: string | undefined, others: Array<string | undefined>): string | undefined {
  if (!value) {
    return undefined;
  }
  return others.some((other) => other && sameText(value, other)) ? undefined : value;
}

function containedIn(haystack: string | undefined, needle: string | undefined): boolean {
  if (!haystack || !needle) {
    return false;
  }
  return normalize(haystack).includes(normalize(needle));
}

function isGenericSuggestedFix(value: string): boolean {
  return /^(?:investigate the recorded failure|review the stored evidence|investigate the recorded request)/i.test(
    value,
  );
}

function dedupeSentences(value: string): string {
  const parts = value
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  return uniqueList(parts).join(' ');
}

function uniqueList(values: string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const value of values) {
    const key = normalize(value);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    unique.push(value);
  }
  return unique;
}

function sameText(left: string | undefined, right: string | undefined): boolean {
  return Boolean(left && right && normalize(left) === normalize(right));
}

function normalize(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

function capitalize(value: string): string {
  return value.length === 0 ? value : value.charAt(0).toUpperCase() + value.slice(1);
}

function omitEmpty(value: unknown): unknown {
  if (Array.isArray(value)) {
    const items = value.map(omitEmpty).filter((item) => item !== undefined);
    return items;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .map(([key, item]) => [key, omitEmpty(item)] as const)
      .filter(([, item]) => item !== undefined && item !== '');
    return Object.fromEntries(entries);
  }
  if (value === null || value === undefined) {
    return undefined;
  }
  return value;
}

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

function humanizeCheckId(checkId: string): string {
  const last = checkId.split('.').pop() ?? checkId;
  const words = last.replaceAll('_', ' ').replaceAll('-', ' ').trim();
  if (words.length === 0) {
    return checkId;
  }
  return words.charAt(0).toUpperCase() + words.slice(1);
}
