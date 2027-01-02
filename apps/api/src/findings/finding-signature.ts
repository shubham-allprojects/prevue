import { findingAffectedUrl, splitFingerprint } from './handoff.js';

const VOLATILE_TOKEN =
  /(?:nonce|sha256)-[A-Za-z0-9+/=_-]+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[a-z0-9]{20,}/gi;
const SCREENSHOT_PATH = /screenshot stored at \S+|\S+\.png\b/gi;

export type GroupableFinding = {
  id: string;
  scanId: string;
  fingerprint: string;
  classification: string;
  module: string;
  severity: string;
  title: string;
  status: string;
  comparison: string | null;
  createdAt: Date | string;
  rootCause?: string | null;
  evidenceNotes?: string[] | string | null;
  affectedUrl?: string | null;
};

export function findingGroupKey(finding: GroupableFinding): string {
  const { checkId, target } = splitFingerprint(finding.fingerprint);
  const pageUrl = finding.affectedUrl ?? findingAffectedUrl(finding.fingerprint);
  const signature = findingSignature(finding, checkId, target, pageUrl);
  return [finding.scanId, finding.module, finding.classification, checkId, signature].join('|');
}

export function findingSignature(
  finding: GroupableFinding,
  checkId = splitFingerprint(finding.fingerprint).checkId,
  target = splitFingerprint(finding.fingerprint).target,
  pageUrl = finding.affectedUrl ?? findingAffectedUrl(finding.fingerprint),
): string {
  if (checkId.startsWith('a11y.')) {
    return normalizeFindingText(`${checkId} ${selectorFromTarget(target)}`, pageUrl);
  }
  if (checkId.startsWith('sec.') || checkId.startsWith('perf.')) {
    const detail = recordedDetail(finding);
    return normalizeFindingText(detail.length > 0 ? `${checkId} ${detail}` : checkId, pageUrl);
  }

  const recorded = recordedDetail(finding);
  if (recorded.length === 0) {
    return normalizeFindingText(finding.fingerprint, pageUrl);
  }
  return normalizeFindingText(recorded, pageUrl);
}

export function normalizeFindingText(value: string, pageUrl: string | null): string {
  let text = value.toLowerCase();
  if (pageUrl) {
    text = text.replaceAll(pageUrl.toLowerCase(), ' ');
    const withoutHash = pageUrl.split('#')[0]?.toLowerCase();
    if (withoutHash && withoutHash !== pageUrl.toLowerCase()) {
      text = text.replaceAll(withoutHash, ' ');
    }
  }
  return text
    .replace(SCREENSHOT_PATH, ' ')
    .replace(VOLATILE_TOKEN, ' ')
    .replace(/https?:\/\/[^\s]+/gi, (url) => stripVolatileUrl(url))
    .replace(/[^a-z0-9./:_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function recordedDetail(finding: GroupableFinding): string {
  if (finding.rootCause && finding.rootCause.trim().length > 0) {
    return finding.rootCause;
  }
  const notes = Array.isArray(finding.evidenceNotes)
    ? finding.evidenceNotes.join(' ')
    : typeof finding.evidenceNotes === 'string'
      ? finding.evidenceNotes
      : '';
  return [notes, finding.title].filter((item) => item.length > 0).join(' ');
}

function selectorFromTarget(target: string): string {
  const hash = target.indexOf('#');
  return hash >= 0 ? target.slice(hash + 1) : target;
}

function stripVolatileUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.replace(VOLATILE_TOKEN, '');
    return `${parsed.host}${path}`.toLowerCase();
  } catch {
    return url.toLowerCase();
  }
}
